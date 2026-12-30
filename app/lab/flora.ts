/**
 * Vegetation test page: ?view=trees|meadow|wheat|crops|forest|cards &cam=x,y,z &at=x,y,z &wind=0…1 &snow= &wet=
 * &lod=70 &msaa=1 &fov=50
 */
import * as THREE from 'three';
import { bench } from './common';
import { worldUniforms } from '../src/world/atmosphere';
import {
  PLANT_KINDS,
  TREE_KINDS,
  createPlants,
  createTreeImpostors,
  createTreeLod0,
  floraUniforms,
  loadFlora,
  setFloraMsaa,
  setTree,
} from '../src/world/flora';
import type { PlantInstance, PlantKind, TreeInstance, TreeKind } from '../src/world/flora';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => Number(q.get(k) ?? d);
const vec = (k: string, d: string) => new THREE.Vector3().fromArray((q.get(k) ?? d).split(',').map(Number));
const view = q.get('view') ?? 'trees';
const b = bench();
worldUniforms.uWind.value.z = num('wind', 0.35);
worldUniforms.uSnow.value = num('snow', 0);
worldUniforms.uWet.value = num('wet', 0);
floraUniforms.uTreeLodDist.value = num('lod', 70);
setFloraMsaa(num('msaa', 1) === 1);
b.camera.fov = num('fov', 50);
b.camera.updateProjectionMatrix();

let seed = 7;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const O = new THREE.Vector3();
const flora = await loadFlora();

function near(trees: TreeInstance[], shadows = true): void {
  for (const kind of TREE_KINDS) {
    const list = trees.filter((t) => t.kind === kind);
    if (!list.length) continue;
    const m = createTreeLod0(flora, kind, list.length, shadows);
    list.forEach((t, i) => setTree(m, i, t));
    m.count = list.length;
    m.computeBoundingSphere();
    b.scene.add(m);
  }
}
function tree(kind: TreeKind, x: number, z: number, vary = 0.15): TreeInstance {
  const h = flora.meta.trees[kind].height * (1 + (rnd() * 2 - 1) * vary);
  return {
    kind,
    x,
    y: 0,
    z,
    h,
    w: 1 + (rnd() - 0.5) * vary,
    tint: (rnd() * 2 - 1) * vary * 5,
    rot: rnd() * 6.28,
  };
}
function field(
  mix: [PlantKind, number][],
  x0: number,
  z0: number,
  w: number,
  d: number,
  perM2: number,
): PlantInstance[] {
  const sum = mix.reduce((s, m) => s + m[1], 0);
  return Array.from({ length: Math.round(w * d * perM2) }, () => {
    let r = rnd() * sum;
    const kind = (mix.find((m) => (r -= m[1]) <= 0) ?? mix[0]!)[0];
    const k = 0.85 + rnd() * 0.3;
    return {
      kind,
      x: x0 + rnd() * w,
      y: 0,
      z: z0 + rnd() * d,
      scale: 0.8 + rnd() * 0.45,
      rot: rnd() * 6.28,
      tint: new THREE.Color(k * (0.95 + rnd() * 0.12), k, k * 0.95),
    };
  });
}
const MEADOW: [PlantKind, number][] = [
  ['grass_mid', 40],
  ['grass_short', 30],
  ['grass_seed', 14],
  ['clover', 8],
  ['daisy', 4],
  ['buttercup', 4],
  ['poppy', 1.5],
  ['sage', 2],
  ['cornflower', 1],
  ['dandelion', 2],
];

let cam: string;
let at: string;
if (view === 'trees') {
  // pairs: near model and, 15 m to its right and 24 m further back (beyond the hand-over distance), its impostor
  const lod: TreeInstance[] = [];
  const imp: TreeInstance[] = [];
  const pick = q.get('kinds')?.split(',') as TreeKind[] | undefined;
  (pick ?? TREE_KINDS).forEach((kind, i) => {
    const t = { ...tree(kind, i * 34, 0, 0), rot: 0, w: 1, tint: 0, z: 12 };
    lod.push(t);
    imp.push({ ...t, x: t.x + 15, z: -12 });
  });
  near(lod);
  b.scene.add(createTreeImpostors(flora, imp, O));
  cam = '127,8,300';
  at = '127,12,0';
  b.camera.fov = num('fov', 40);
  b.camera.updateProjectionMatrix();
  floraUniforms.uTreeLodDist.value = num('lod', 300);
} else if (view === 'meadow') {
  b.scene.add(createPlants(flora, field(MEADOW, -20, -40, 40, 40, num('density', 9)), O));
  cam = '0,1.6,2';
  at = '0,0.5,-8';
} else if (view === 'wheat' || view === 'crops') {
  const crops: PlantKind[] =
    view === 'wheat' ? ['wheat'] : ['barley', 'maize', 'sunflower', 'rapeseed', 'wheat'];
  crops.forEach((c, i) => {
    const w = 40 / crops.length;
    b.scene.add(
      createPlants(
        flora,
        field([[c, 1]], -20 + i * w, -40, w - 1, 40, c === 'maize' || c === 'sunflower' ? 4 : 9),
        O,
      ),
    );
  });
  cam = '0,1.9,4';
  at = '0,0.8,-8';
} else if (view === 'cards') {
  PLANT_KINDS.forEach((kind, i) =>
    b.scene.add(
      createPlants(
        flora,
        [
          {
            kind,
            x: (i % 7) * 1.4 - 4.2,
            y: 0,
            z: -Math.floor(i / 7) * 2.2,
            scale: 1,
            rot: 0,
            tint: new THREE.Color(1, 1, 1),
          },
        ],
        O,
      ),
    ),
  );
  cam = '0,2.4,6';
  at = '0,0.8,0';
} else {
  const trees: TreeInstance[] = [];
  for (let i = 0; i < num('n', 1400); i++) {
    const x = rnd() * 260 - 130;
    const z = -80 - rnd() * 220;
    const r = rnd();
    trees.push(
      tree(
        r < 0.5
          ? 'spruce_a'
          : r < 0.68
            ? 'spruce_b'
            : r < 0.84
              ? 'beech'
              : r < 0.93
                ? 'oak'
                : r < 0.97
                  ? 'larch'
                  : 'birch',
        x,
        z,
      ),
    );
  }
  for (let i = 0; i < 60; i++) trees.push(tree('bush', rnd() * 260 - 130, -76 - rnd() * 5));
  for (const [k, x, z] of [
    ['spruce_a', -14, -22],
    ['spruce_b', -7, -26],
    ['beech', 9, -30],
    ['birch', 20, -26],
    ['fruit', 3, -14],
    ['bush', -3, -12],
    ['larch', -24, -34],
    ['oak', 30, -44],
  ] as const)
    trees.push(tree(k, x, z));
  near(trees.filter((t) => t.z > -90));
  b.scene.add(createTreeImpostors(flora, trees, O));
  b.scene.add(createPlants(flora, field(MEADOW, -20, -30, 40, 30, 7), O));
  cam = '0,1.7,3';
  at = '0,5,-40';
}
b.camera.position.copy(vec('cam', cam));
b.controls.target.copy(vec('at', at));
b.controls.update();
const s = b.sun.shadow.camera;
s.left = s.bottom = -50;
s.right = s.top = 50;
s.updateProjectionMatrix();
b.run();
Object.assign(window, { __info: () => ({ ...b.renderer.info.render }), THREE });
