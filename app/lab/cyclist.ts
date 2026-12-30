/**
 * Test bench for the rider: /lab/cyclist.html?view=back&state=climb
 *   view   back | side | left | front | chase | top
 *   state  cruise | climb | stand | sprint | tuck | corner | left | coast | brake | stop | tour (all in turn)
 *   color, name, n (riders side by side), t (seconds simulated before the first frame), crank (fixed angle in degrees),
 *   lod=1, blob=1, freeze=1
 */
import * as THREE from 'three';
import { Avatar, type RiderMotion } from '../src/world/avatar';
import { bench } from './common';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const base: RiderMotion = { cadence: 88, speed: 9, gradePct: 0, curvature: 0, powerW: 210, braking: 0 };
const STATES: Record<string, RiderMotion> = {
  cruise: base,
  climb: { ...base, cadence: 74, speed: 4, gradePct: 7, powerW: 280 },
  stand: { ...base, cadence: 62, speed: 3.6, gradePct: 11, powerW: 330 },
  sprint: { ...base, cadence: 108, speed: 15, powerW: 820 },
  tuck: { ...base, cadence: 0, speed: 17, gradePct: -8, powerW: 0 },
  corner: { ...base, cadence: 0, speed: 9, gradePct: -5, powerW: 0, curvature: 1 / 15 },
  left: { ...base, cadence: 0, speed: 9, gradePct: -5, powerW: 0, curvature: -1 / 15 },
  coast: { ...base, cadence: 0, speed: 8, powerW: 0 },
  brake: { ...base, cadence: 0, speed: 8, gradePct: -6, powerW: 0, braking: 1 },
  stop: { ...base, cadence: 0, speed: 0, powerW: 0 },
};
const VIEWS: Record<string, [THREE.Vector3Tuple, THREE.Vector3Tuple]> = {
  back: [
    [0.3, 1.7, -3.2],
    [0, 0.9, 0],
  ],
  side: [
    [-3.3, 1.1, 0.1],
    [0, 0.86, 0],
  ],
  left: [
    [3.3, 1.1, 0.1],
    [0, 0.86, 0],
  ],
  front: [
    [-1.3, 1.5, 3.1],
    [0, 0.9, 0],
  ],
  chase: [
    [0, 2.4, -6.5],
    [0, 1, 15],
  ],
  top: [
    [-1.2, 3.6, -1.6],
    [0, 0.9, 0],
  ],
  close: [
    [-0.9, 1.9, -1.7],
    [0, 1.15, 0],
  ],
  legs: [
    [-1.7, 0.75, -1.2],
    [0, 0.6, -0.15],
  ],
  hands: [
    [1.1, 1.4, 1.3],
    [0.1, 0.95, 0.4],
  ],
};

const { renderer, scene, camera, controls, sun, run } = bench();
const [eye, target] = VIEWS[q.get('view') ?? 'back'] ?? VIEWS.back!;
camera.position.set(...eye);
camera.fov = q.get('view') === 'chase' ? 62 : 38;
camera.updateProjectionMatrix();
controls.target.set(...target);
controls.update();

const road = new THREE.Mesh(
  new THREE.PlaneGeometry(6, 300).rotateX(-Math.PI / 2),
  new THREE.MeshLambertMaterial({ color: 0x55585c }),
);
road.position.y = 0.002;
road.receiveShadow = true;
scene.add(road);

const n = num('n', 1);
const colors = [
  q.get('color') ?? '#e63946',
  '#1d6fd1',
  '#f2b705',
  '#1f9d55',
  '#7b3fe4',
  '#ff7a1a',
  '#ffffff',
];
const riders = Array.from({ length: n }, (_, i) => {
  const a = new Avatar(
    colors[i % colors.length]!,
    n > 1 ? `Rider ${i + 1}` : (q.get('name') ?? undefined),
    !q.has('blob'),
  );
  a.root.position.set(((i % 5) - (Math.min(n, 5) - 1) / 2) * 1.1, 0, Math.floor(i / 5) * 2.4);
  if (q.has('lod')) a.setLod(100);
  if (q.has('blob')) {
    sun.castShadow = false;
  }
  scene.add(a.root);
  return a;
});

const names = Object.keys(STATES);
const state = q.get('state') ?? 'cruise';
const motion = (t: number) =>
  STATES[state === 'tour' ? names[Math.floor(t / 6) % names.length]! : state] ?? base;
if (q.has('grade')) for (const a of riders) a.setPitch(Math.atan(num('grade', 0) / 100));

void Avatar.preload().then(() => {
  for (let t = 0; t < num('t', 6); t += 1 / 60) for (const a of riders) a.update(1 / 60, motion(0));
  if (q.has('crank'))
    for (const a of riders) {
      const goal = (num('crank', 0) * Math.PI) / 180;
      for (let i = 0; i < 2000 && Math.cos(a.pose.crank - goal) < 0.999; i++) a.update(1 / 250, motion(0));
    }
  let time = 0;
  let frames = 0;
  run((dt) => {
    time += dt;
    if (q.has('freeze') && ++frames > 6) renderer.setAnimationLoop(null);
    if (!q.has('freeze')) for (const a of riders) a.update(dt, motion(time));
  });
});
