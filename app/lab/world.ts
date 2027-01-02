/**
 * The whole world at one spot, without the app around it.
 * ?route=zugersee|chasseral|hills|flat &d=metres &q=low|medium|high &weather=sunny… &cam=chase|high|first
 * &v=m/s &ride=1 (keeps moving) &x= &y= &z= (camera offset: right, up, back) &yaw=deg &others=n &scale=
 * &clean=1 (a tight group without name tags, for pictures)
 */
import * as THREE from 'three';
import type { ProcessedRoute } from '@/routes/model';
import { RouteCourse } from '@/routes/course';
import { buildRoute } from '@/routes/pipeline';
import { builtinDef, loadBuiltinRoute } from '@/routes/builtin/load';
import type { QualityPreset, WeatherSetting } from '@/store/settingsModel';
import { syntheticTerrain } from '@/world/synth';
import { loadLandmarks } from '@/world/landmarks';
import { loadTerrain } from '@/world/terrain/data';
import { World, type RiderRender } from '@/world/World';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);

function madeUp(hills: boolean): ProcessedRoute {
  const n = 1800;
  const d: number[] = [];
  const e: number[] = [];
  const no: number[] = [];
  const ele: number[] = [];
  let x = 3_600_000;
  let y = 900_000;
  let a = 0.4;
  for (let i = 0; i < n; i++) {
    d.push(i * 10);
    e.push(x);
    no.push(y);
    ele.push(hills ? 420 + 260 * (1 - Math.cos(i / 210)) + 25 * Math.sin(i / 33) : 60 + 6 * Math.sin(i / 60));
    a += Math.sin(i / 37) * 0.035 + Math.sin(i / 11) * 0.02;
    x += Math.cos(a) * 10;
    y += Math.sin(a) * 10;
  }
  return buildRoute({
    id: hills ? 'lab-hills' : 'lab-flat', name: 'lab', d, e, n: no, ele, step: 10, total: (n - 1) * 10,
    loop: false, waypoints: [], source: 'gpx',
  }); // prettier-ignore
}

const lab = window as unknown as Record<string, unknown>;
const id = q.get('route') ?? 'zugersee';
const def = builtinDef(id) ?? builtinDef(`builtin-${id}`);
const t0 = performance.now();
const route = def ? await loadBuiltinRoute(def.id)! : madeUp(id !== 'flat');
const data = def ? await loadTerrain(def.terrainUrl) : await syntheticTerrain(route);
lab.__terrainMs = performance.now() - t0;
if (q.has('twice')) {
  // leaving a ride and starting another one: shared assets must survive a new WebGL context
  const c = document.createElement('canvas');
  const w = new World(c, new RouteCourse(route), 'low', data, { synthetic: !def, weather: 'sunny' });
  w.resize(320, 180);
  let on = true;
  const step = () => {
    if (!on) return;
    w.frame(
      0.016,
      {
        id: 'self',
        name: '',
        color: '#fff',
        d: 9000,
        lane: 0.9,
        cadence: 85,
        speed: 9,
        direction: 1,
        opacity: 1,
        powerW: 200,
      },
      [],
    );
    requestAnimationFrame(step);
  };
  step();
  await w.ready;
  on = false;
  w.dispose();
}
const canvas = document.getElementById('c') as HTMLCanvasElement;
const course = new RouteCourse(route);
const world = new World(canvas, course, (q.get('q') ?? 'low') as QualityPreset, data, {
  synthetic: !def,
  weather: (q.get('weather') ?? 'sunny') as WeatherSetting,
  landmarks: await loadLandmarks(route.id),
});
world.resize(innerWidth, innerHeight);
if (q.has('scale')) world.setRenderScale(num('scale', 1));
for (let i = 0; i < ['chase', 'high', 'first'].indexOf(q.get('cam') ?? 'chase'); i++) world.toggleCamera();
lab.__world = world;
lab.__THREE = THREE;

let d = num('d', 300);
lab.__setD = (x: number) => (d = x);
const v = num('v', 9);
const clean = q.has('clean');
const others: RiderRender[] = Array.from({ length: num('others', 0) }, (_, i) => ({
  id: `o${i}`, name: clean ? '' : `Rider ${i + 1}`,
  color: (clean ? ['#f4f4f2', '#1f5fbf', '#f2b500', '#2f9e44', '#f4f4f2'] : ['#d52b1e', '#2a7de1', '#f2b500', '#2f9e44'])[i % 4]!,
  d: d + (clean ? 2.6 + i * 2.3 : 6 + i * 5), lane: clean ? 1.5 - ((i * 1.1) % 1.9) : 0.9 - (i % 3) * 0.7,
  cadence: 82 + i * 3, speed: v, direction: 1, opacity: 1, powerW: 220,
})); // prettier-ignore
const free = ['x', 'y', 'z', 'yaw', 'pitch'].some((k) => q.has(k));
if (free) {
  const cam = world.camera;
  world.rig.update = (_dt, c) => {
    const right = new THREE.Vector3(-c.fwd.z, 0, c.fwd.x);
    cam.position.copy(c.p).addScaledVector(right, num('x', 0)).addScaledVector(c.fwd, -num('z', 5));
    cam.position.y += num('y', 2);
    const yaw = THREE.MathUtils.degToRad(num('yaw', 0));
    const f = c.fwd.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);
    cam.lookAt(
      cam.position
        .clone()
        .addScaledVector(f, 10)
        .add(new THREE.Vector3(0, Math.tan(THREE.MathUtils.degToRad(num('pitch', -4))) * 10, 0)),
    );
    cam.fov = num('fov', 56);
    cam.updateProjectionMatrix();
  };
}
let last = performance.now();
let after = 0;
const cpu: number[] = [];
lab.__cpu = cpu;
const loop = (now: number) => {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (q.has('ride') && lab.__ready) d += v * dt;
  const a = performance.now();
  world.frame(
    dt,
    {
      id: 'self',
      name: 'me',
      color: q.get('color') ?? '#d52b1e',
      d,
      lane: 0.9,
      cadence: 85,
      speed: v,
      direction: 1,
      opacity: 1,
      powerW: num('w', 220),
    },
    others,
  );
  cpu.push(performance.now() - a);
  if (cpu.length > 600) cpu.shift();
  if (world.settled) after++;
  if (after > 6) lab.__ready = true;
};
requestAnimationFrame(loop);
/** PNG of the current picture; taken here because the buffer is empty again after the frame. */
lab.__snap = () => {
  world.renderer.render(world.scene, world.camera);
  return canvas.toDataURL('image/png');
};
/** Where the triangles go: instances included, per object name or type. */
lab.__census = () => {
  const out: Record<string, [number, number]> = {};
  world.scene.traverseVisible((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry as THREE.InstancedBufferGeometry;
    const n = (g.index?.count ?? g.attributes.position?.count ?? 0) / 3;
    const k = (m as THREE.InstancedMesh).isInstancedMesh
      ? (m as THREE.InstancedMesh).count
      : (g as { isInstancedBufferGeometry?: boolean }).isInstancedBufferGeometry
        ? g.instanceCount
        : 1;
    let name =
      m.name ||
      o.parent?.name ||
      String((m.material as THREE.Material).customProgramCacheKey?.()).slice(0, 24) ||
      m.type;
    if (name.length > 30) name = name.slice(0, 30);
    const e = (out[name] ??= [0, 0]);
    e[0]++;
    e[1] += Math.min(n, 1e7) * Math.min(k, 1e6);
  });
  return Object.entries(out)
    .sort((a, b) => b[1][1] - a[1][1])
    .map(([k, v]) => `${k}: ${v[0]}x ${Math.round(v[1] / 100) / 10}k`);
};
