/**
 * Buildings test bench.
 *   ?style=all                             line-up of all styles (default); ?style=chalet for one, varied footprints
 *   ?route=zugersee&e=2681650&n=1224150    real place; &az=45&dist=25 camera, &eye=1.8 above ground, &look=5
 *   ?route=zugersee&d=500                 rider's view at 500 m, &turn=20 degrees to the right
 *   &lod=1  &r=250 radius  &dusk=1  &snow=1  &wet=1  &flat=1 (textures not loaded)
 */
import * as THREE from 'three';
import { loadBuiltinRoute } from '../src/routes/builtin/load';
import { worldUniforms } from '../src/world/atmosphere';
import {
  BUILDING_STYLES,
  buildingsGeometry,
  createBuildingContext,
  createBuildingMaterial,
  loadFacades,
  type BuildingStyle,
} from '../src/world/terrain/buildings';
import { BUILDING_KIND, loadTerrain, type Building } from '../src/world/terrain/data';
import { TerrainSampler } from '../src/world/terrain/sampler';
import { bench } from './common';

const p = new URLSearchParams(location.search);
const num = (k: string, d: number) => (p.has(k) ? Number(p.get(k)) : d);
const lod = num('lod', 0) as 0 | 1;
const { scene, camera, controls, sun, run } = bench({ ground: false });
worldUniforms.uDusk.value = num('dusk', 0);
worldUniforms.uSnow.value = num('snow', 0);
worldUniforms.uWet.value = num('wet', 0);
if (num('dusk', 0)) sun.intensity = 0.4;
const span = num('shadow', 60);
Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span, far: 600 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.06;

function add(geo: THREE.BufferGeometry | null) {
  if (!geo) return;
  const m = new THREE.Mesh(geo, createBuildingMaterial());
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  (window as unknown as { __tris: number }).__tris = (geo.index?.count ?? 0) / 3;
}

function lineup(only: string | null) {
  const E0 = 2_680_000;
  const N0 = 1_220_000;
  const frame = { ground: () => 0, wx: (e: number) => e - E0, wz: (n: number) => -(n - N0) };
  const poly = (e: number, n: number, pts: number[][], h: number, kind = 0): Building => ({
    pts: new Float64Array(pts.flatMap(([x, y]) => [E0 + e + x!, N0 + n + y!])),
    h,
    minH: 0,
    kind,
  });
  const box = (w: number, d: number) => [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ];
  const ell = (w: number, d: number, a: number, b: number) => [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, -d / 2 + b],
    [-w / 2 + a, -d / 2 + b],
    [-w / 2 + a, d / 2],
    [-w / 2, d / 2],
  ];
  const size: Record<BuildingStyle, [number, number, number]> = {
    chalet: [11, 13, 9.5],
    house: [12, 9, 9.5],
    oldTown: [9, 13, 14],
    riegel: [13, 10, 12],
    farm: [26, 14, 13],
    barn: [14, 9, 8],
    shed: [6, 4, 3.5],
    garage: [6, 6, 3],
    apartments: [24, 13, 15],
    villa: [14, 10, 6.6],
    office: [30, 18, 18],
    industrial: [40, 24, 9],
    church: [26, 12, 17],
    churchTower: [6.5, 6.5, 38],
    highRise: [22, 20, 48],
    greenhouse: [22, 9, 5],
    castle: [9, 9, 24],
    stack: [4, 4, 25],
  };
  const styles = only && only !== 'all' ? [only as BuildingStyle] : BUILDING_STYLES;
  let x = 0;
  const geos: [Building, BuildingStyle][] = [];
  for (const st of styles)
    for (let v = 0; v < (styles.length > 1 ? 1 : 5); v++) {
      const [w, d, h] = size[st];
      const kind = st.startsWith('church') ? BUILDING_KIND.worship : 0;
      const pts = v % 2 && w > 8 ? ell(w * 1.3, d * 1.3, w * 0.6, d * 0.65) : box(w, d);
      x += w * 0.65 + 3;
      geos.push([poly(x, 0, pts, h, kind), st]);
      x += w * 0.65 + 3;
    }
  for (const [b, style] of geos)
    add(buildingsGeometry([b], frame, num('seed', 1), undefined, { lod, style }));
  const g = new THREE.Mesh(
    new THREE.PlaneGeometry(1200, 300).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0x6f8f45 }),
  );
  g.receiveShadow = true;
  scene.add(g);
  const cx = num('x', x / 2);
  camera.position.set(cx + num('dx', 0), num('eye', 9), num('dist', x * 0.6));
  controls.target.set(cx, num('look', 6), 0);
}

async function place(id: string) {
  const [route, data] = await Promise.all([
    loadBuiltinRoute(`builtin-${id}`)!,
    loadTerrain(new URL(`../src/routes/builtin/${id}.terrain.bin`, import.meta.url).href),
  ]);
  const s = new TerrainSampler(data, route);
  const pts = route.points;
  const at = pts.findIndex((q) => q.d >= num('d', 0));
  const e0 = num('e', pts[at]!.x);
  const n0 = num('n', pts[at]!.z);
  const R = num('r', 250);
  const near = data.buildings.filter((b) => Math.hypot(b.pts[0]! - e0, b.pts[1]! - n0) < R);
  const t0 = performance.now();
  const context = createBuildingContext(data.buildings);
  const t1 = performance.now();
  const frame = {
    ground: (e: number, n: number) => s.surface(e, n, 10),
    wx: (e: number) => e - e0,
    wz: (n: number) => -(n - n0),
    roadDist: (e: number, n: number) => s.road(e, n).dist,
  };
  const stats = { buildings: 0, gable: 0, triangles: 0 };
  add(buildingsGeometry(near, frame, num('seed', 1), stats, { lod, context }));
  console.info(
    `context ${(t1 - t0).toFixed(1)} ms, ${near.length} buildings in ${(performance.now() - t1).toFixed(1)} ms`,
    JSON.stringify(stats),
  );
  const N = 160;
  const G = R + 150;
  const g = new THREE.PlaneGeometry(2 * G, 2 * G, N, N).rotateX(-Math.PI / 2);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const e = e0 + pos.getX(i);
    const n = n0 - pos.getZ(i);
    pos.setY(i, s.surface(e, n, 10));
    c.set(s.road(e, n).dist < 5 ? 0x5d5d60 : s.cover(e, n) === 3 ? 0x8a8f78 : 0x6f8f45);
    c.toArray(col, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const ground = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
  ground.receiveShadow = true;
  scene.add(ground);
  const az = (num('az', 0) * Math.PI) / 180;
  const d = num('dist', 25);
  const cx = Math.sin(az) * d;
  const cz = -Math.cos(az) * d;
  const y0 = s.surface(e0, n0, 10);
  camera.position.set(cx, s.surface(e0 + cx, n0 - cz, 10) + num('eye', 1.8), cz);
  controls.target.set(0, y0 + num('look', 4), 0);
  if (p.has('d')) {
    const q = pts[at + 3]!;
    const turn = (num('turn', 0) * Math.PI) / 180;
    const dir = new THREE.Vector3(q.x - e0, 0, n0 - q.z).normalize().applyAxisAngle(camera.up, -turn);
    camera.position.set(0, pts[at]!.y + num('eye', 1.8), 0);
    controls.target.copy(camera.position).addScaledVector(dir, 30);
    controls.target.y += num('look', 2);
  }
  sun.target.position.set(0, y0, 0);
  scene.add(sun.target);
  sun.position.set(-150, y0 + 180, 120);
}

worldUniforms.uSkyA.value = await new THREE.TextureLoader().loadAsync(
  new URL('../src/world/assets/sky-fair.webp', import.meta.url).href,
);
if (!p.has('flat')) await loadFacades();
if (p.has('route')) await place(p.get('route')!);
else lineup(p.get('style'));
controls.update();
run();
