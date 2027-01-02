/** Landmarks between Andermatt and Disentis over the Oberalppass. */
import type * as THREE from 'three';
import { bar, box, column, gable, hip, model, PAINT, paint, repeat, slab, turned } from './kit';
import type { RouteLandmark } from './types';
import { BufferAttribute, BufferGeometry } from 'three';

type Geo = THREE.BufferGeometry;
type Flat = readonly (readonly [number, number])[];
type Point = readonly [number, number, number];

const WHITE = 0xe6e3da;
const TRIM = 0xcfcbc0;
const SHINGLE = 0x5f574e;
const DARK = 0x23282c;

const at = (g: Geo, x: number, y: number, z: number, turn = 0): Geo => g.rotateY(turn).translate(x, y, z);

const faces = (tri: readonly Point[], colour: number): Geo => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(tri.flat()), 3));
  g.computeVertexNormals();
  return paint(g, colour);
};

/** Walls over a ground plan of [x, z] corners, counter-clockwise seen from above. */
const walls = (plan: Flat, y0: number, y1: number, colour: number): Geo =>
  faces(
    plan.flatMap(([ax, az], i): Point[] => {
      const [bx, bz] = plan[(i + 1) % plan.length]!;
      return [
        [ax, y0, az],
        [bx, y0, bz],
        [bx, y1, bz],
        [ax, y0, az],
        [bx, y1, bz],
        [ax, y1, az],
      ];
    }),
    colour,
  );

/** The same plan, its edges moved out by `d`. */
const grow = (plan: Flat, d: number): Flat =>
  plan.map(([x, z], i) => {
    const [px, pz] = plan[(i + plan.length - 1) % plan.length]!;
    const [nx, nz] = plan[(i + 1) % plan.length]!;
    const a = Math.hypot(x - px, z - pz);
    const b = Math.hypot(nx - x, nz - z);
    // outward normals of both edges
    const [ux, uz] = [-(z - pz) / a, (x - px) / a];
    const [vx, vz] = [-(nz - z) / b, (nx - x) / b];
    const k = d / (1 + ux * vx + uz * vz);
    return [x + (ux + vx) * k, z + (uz + vz) * k];
  });

/** Roof from the eaves (plan at height y) up to one ridge point per corner. */
const roof = (plan: Flat, y: number, ridge: readonly Point[], colour: number): Geo =>
  faces(
    plan.flatMap(([ax, az], i): Point[] => {
      const j = (i + 1) % plan.length;
      const [bx, bz] = plan[j]!;
      const [p, q] = [ridge[i]!, ridge[j]!];
      const tri: Point[] = [[ax, y, az], [bx, y, bz], q];
      return p === q ? tri : [...tri, [ax, y, az], q, p];
    }),
    colour,
  );

/** Gable roof of an even thickness, open below so that the gable walls show; ridge along x. */
const pitched = (w: number, rise: number, d: number, colour: number, t = 0.28): Geo =>
  slab(
    [
      [-d / 2, 0],
      [0, rise],
      [d / 2, 0],
      [d / 2, t],
      [0, rise + t],
      [-d / 2, t],
    ],
    w,
    colour,
  )
    .translate(0, 0, w / 2)
    .rotateY(Math.PI / 2);

const arc = (w: number, h: number, n = 8): [number, number][] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = (Math.PI * i) / n;
    return [(w / 2) * Math.cos(a), h - w / 2 + (w / 2) * Math.sin(a)];
  });

/** Round-headed panel (window, door, opening); its front is at z = 0. */
const arched = (w: number, h: number, colour: number, depth = 0.3): Geo =>
  slab([[-w / 2, 0], [w / 2, 0], ...arc(w, h)], depth, colour);

/** Round-headed frame around an opening of w × h. */
const frame = (w: number, h: number, t: number, colour: number, depth = 0.3, n = 8): Geo =>
  slab(
    [
      [-w / 2 - t, 0],
      [-w / 2, 0],
      ...arc(w, h, n).reverse(),
      [w / 2, 0],
      [w / 2 + t, 0],
      ...arc(w + 2 * t, h + t, n),
    ],
    depth,
    colour,
  );

/** Disc standing on its edge: oculus, clock. */
const disc = (r: number, colour: number, depth = 0.2, sides = 20): Geo =>
  column(r, r, depth, colour, sides).rotateX(Math.PI / 2);

const cross = (x: number, y: number, z: number, h: number, colour: number = PAINT.gold): Geo[] => [
  bar([x, y, z], [x, y + h, z], h * 0.03 + 0.02, colour, 5),
  bar([x - h * 0.26, y + h * 0.68, z], [x + h * 0.26, y + h * 0.68, z], h * 0.03 + 0.02, colour, 5),
];

/** White baroque chapel with a red turret and a green onion above Andermatt; +x runs to the choir. */
function mariahilf(): THREE.Object3D {
  const plan: Flat = [
    [-7.4, 4.6],
    [7.6, 4.6],
    [10.7, 1.6],
    [10.7, -3.2],
    [7.6, -6.2],
    [-7.4, -6.2],
  ];
  const z0 = -0.8;
  const west: Point = [-5.2, 12.2, z0];
  const east: Point = [5.6, 12.2, z0];
  const copper = 0x4f7d68;
  const parts: Geo[] = [
    walls(plan, -5, 7.4, WHITE),
    walls(grow(plan, 0.18), 6.95, 7.35, TRIM),
    walls(grow(plan, 0.12), -5, 0.6, TRIM),
    roof(grow(plan, 0.6), 7.3, [west, east, east, east, east, west], SHINGLE),
    // lower porch in the west
    box(2.6, 9.6, 9.4, WHITE).translate(-8.6, -5, z0),
    faces(
      [
        [-10.3, 4.5, 4.4],
        [-7.3, 6.6, 3],
        [-10.3, 4.5, -6],
        [-10.3, 4.5, -6],
        [-7.3, 6.6, 3],
        [-7.3, 6.6, -4.6],
        [-10.3, 4.5, 4.4],
        [-7.3, 4.5, 4.4],
        [-7.3, 6.6, 3],
        [-7.3, 4.5, -6],
        [-10.3, 4.5, -6],
        [-7.3, 6.6, -4.6],
      ],
      SHINGLE,
    ),
    at(arched(1.8, 3.2, PAINT.darkWood), -9.96, 0, z0, -Math.PI / 2),
    // sacristy with its own gable towards the valley path
    box(5.8, 12.4, 3.6, WHITE).translate(6.2, -5, 5),
    slab(
      [
        [-2.9, 0],
        [2.9, 0],
        [0, 2.9],
      ],
      0.3,
      WHITE,
    ).translate(6.2, 7.4, 6.8),
    at(pitched(8, 3.2, 6.8, SHINGLE), 6.2, 7.3, 3.2, Math.PI / 2),
    at(box(0.8, 1, 0.1, PAINT.glass), 6.2, 1.6, 6.84),
    at(box(0.8, 1, 0.1, PAINT.glass), 6.2, 4.6, 6.84),
  ];
  // bays of both long walls: pilasters, blind arches, tall windows
  for (const side of [1, -1]) {
    const z = side > 0 ? 4.6 : -6.2;
    const turn = side > 0 ? 0 : Math.PI;
    const bays = side > 0 ? [-5.2, -1.2] : [-5.2, -1.2, 2.8, 6];
    for (const x of bays) {
      parts.push(at(frame(x > 5 ? 2 : 2.9, 6.3, 0.22, TRIM, 0.3), x, 0.6, z + side * 0.1, turn));
      parts.push(at(box(1.35, 3, 0.1, TRIM), x, 2, z + side * 0.04, turn));
      parts.push(at(box(0.95, 2.6, 0.1, PAINT.glass), x, 2.2, z + side * 0.09, turn));
    }
  }
  // choir: a window or an oculus on each side of the polygon
  parts.push(
    at(disc(0.75, TRIM), 10.66, 5.6, z0, Math.PI / 2),
    at(disc(0.5, PAINT.glass), 10.72, 5.6, z0, Math.PI / 2),
  );
  for (const s of [1, -1]) {
    const [x, z, turn] = [9.15, z0 + s * 3.9, s > 0 ? Math.PI / 4 : (3 * Math.PI) / 4];
    parts.push(at(disc(0.75, TRIM), x, 5.6, z, turn), at(disc(0.5, PAINT.glass, 0.26), x, 5.6, z, turn));
    parts.push(at(box(1.1, 2.6, 0.16, PAINT.glass), x, 1.4, z, turn));
  }
  // turret
  const [tx, tz] = [4.4, z0];
  parts.push(
    box(2.5, 3.9, 2.5, 0xa84a3c).translate(tx, 11, tz),
    box(2.8, 0.25, 2.8, TRIM).translate(tx, 12.7, tz),
    box(2.9, 0.25, 2.9, WHITE).translate(tx, 14.75, tz),
    ...repeat(4, (i) => {
      const a = (i * Math.PI) / 2;
      return at(arched(1.1, 1.6, DARK, 0.2), tx + 1.3 * Math.sin(a), 12.98, tz + 1.3 * Math.cos(a), a);
    }),
    at(column(2.35, 1.05, 1.15, copper, 4), tx, 15, tz, Math.PI / 4),
    turned(
      [
        [0.8, 0],
        [1.15, 0.45],
        [1.3, 0.95],
        [1.1, 1.55],
        [0.62, 2.1],
        [0.28, 2.7],
        [0.1, 4],
      ],
      copper,
      14,
    ).translate(tx, 16.1, tz),
    turned(
      [
        [0, 0],
        [0.2, 0.2],
        [0, 0.4],
      ],
      PAINT.gold,
      8,
    ).translate(tx, 20, tz),
    ...cross(tx, 20.3, tz, 1.3, PAINT.darkWood),
  );
  return model(parts);
}

/** Red lighthouse on the pass with the timber hut of the information centre; +z runs to the road. */
function lighthouse(): THREE.Object3D {
  const red = PAINT.red;
  const parts: Geo[] = [
    column(2.15, 2.15, 2.4, PAINT.concrete, 20).translate(0, -2.1, 0),
    turned(
      [
        [1.85, 0.3],
        [1.8, 0.7],
        [1.72, 0.75],
        [1.5, 6.1],
        [1.62, 6.25],
        [1.85, 6.6],
        [2, 6.75],
        [2, 6.95],
        [0, 6.95],
      ],
      red,
      28,
    ),
    // rings of the iron plates
    ...[2.5, 4.3].map((y) =>
      column(1.72 - 0.041 * y + 0.06, 1.72 - 0.041 * y + 0.06, 0.1, 0x8f150d, 28).translate(0, y, 0),
    ),
    column(1.27, 1.27, 1.25, WHITE, 20).translate(0, 6.95, 0),
    column(1.15, 1.15, 1.75, 0x9fb4bd, 16).translate(0, 8.2, 0),
    ...repeat(10, (i) => {
      const a = (i * Math.PI) / 5;
      const [s, c] = [1.2 * Math.sin(a), 1.2 * Math.cos(a)];
      return bar([s, 8.2, c], [s, 9.95, c], 0.05, WHITE, 4);
    }),
    column(1.27, 1.27, 0.12, WHITE, 20).translate(0, 9.0, 0),
    column(0.4, 0.4, 1.2, 0xe8d98a, 10).translate(0, 8.4, 0),
    turned(
      [
        [1.5, 0],
        [1.5, 0.2],
        [1.3, 0.35],
        [1.1, 0.85],
        [0.7, 1.25],
        [0.35, 1.45],
        [0.35, 1.75],
        [0, 1.95],
      ],
      red,
      24,
    ).translate(0, 9.9, 0),
    // weather vane
    bar([0, 11.8, 0], [0, 13.3, 0], 0.04, DARK, 5),
    bar([-0.45, 12.5, 0], [0.45, 12.5, 0], 0.03, DARK, 4),
    bar([0, 12.5, -0.45], [0, 12.5, 0.45], 0.03, DARK, 4),
    box(0.7, 0.28, 0.04, DARK).translate(0.2, 12.9, 0),
    // door and portholes
    at(box(1, 2.1, 0.2, 0x7d120b), 0, 0.4, 1.68),
    at(disc(0.24, WHITE, 0.14), 0, 3.6, 1.54),
    at(disc(0.17, DARK, 0.18), 0, 3.6, 1.54),
    at(disc(0.24, WHITE, 0.14), 1.54, 5.1, 0, Math.PI / 2),
    at(disc(0.17, DARK, 0.18), 1.54, 5.1, 0, Math.PI / 2),
  ];
  // gallery railing
  const ring = 18;
  for (let i = 0; i < ring; i++) {
    const p = (k: number, y: number): Point => {
      const a = (k * 2 * Math.PI) / ring;
      return [1.95 * Math.sin(a), y, 1.95 * Math.cos(a)];
    };
    parts.push(bar(p(i, 6.9), p(i, 8.05), 0.035, WHITE, 4));
    for (const y of [7.3, 7.68, 8.05]) parts.push(bar(p(i, y), p(i + 1, y), 0.035, WHITE, 4));
  }
  // information centre: dark timber, metal roof, long red board above the eaves, white tent behind
  const hx = -6.9;
  const timber = 0x4a3a2e;
  const wall: Flat = [
    [-2.5, 0],
    [2.5, 0],
    [2.5, 2.9],
    [0, 4.7],
    [-2.5, 2.9],
  ];
  parts.push(
    slab(wall, 8, timber).translate(hx, -0.1, 6.5),
    box(5.1, 1.8, 8.1, PAINT.granite).translate(hx, -1.75, 2.5),
    at(pitched(8.9, 2.15, 5.9, PAINT.steel), hx, 2.78, 2.5, Math.PI / 2),
    ...repeat(5, (i) => box(0.06, 0.1, 8.06, 0x2f241c).translate(hx - 2.5, 0.5 + i * 0.5, 2.5)),
    ...repeat(5, (i) => box(0.06, 0.1, 8.06, 0x2f241c).translate(hx + 2.5, 0.5 + i * 0.5, 2.5)),
    box(1.8, 2.2, 0.12, PAINT.glass).translate(hx, 0.05, 6.52),
    box(2.1, 0.14, 0.2, WHITE).translate(hx, 2.27, 6.52),
    ...repeat(3, (i) => [
      box(0.12, 1.15, 1.5, WHITE).translate(hx + 2.5, 0.95, 0.3 + i * 2.3),
      box(0.2, 0.95, 1.3, PAINT.glass).translate(hx + 2.5, 1.05, 0.3 + i * 2.3),
    ]),
    box(0.14, 0.95, 8, 0x8a2418).translate(hx + 2.75, 3.2, 2.5),
    box(0.18, 0.1, 6.4, WHITE).translate(hx + 2.76, 3.62, 2.5),
    box(5.1, 3.9, 2.9, 0xd9d9d4).translate(hx, -1.3, -3.1),
    at(gable(3.3, 1.1, 5.6, 0xeeeeea), hx, 2.55, -3.15, Math.PI / 2),
  );
  return model(parts);
}

/** Pass chapel right on the road: clock in the gable, open belfry with a slender shingled spire. +z is the gable. */
function tschamut(): THREE.Object3D {
  const apse: Flat = [
    [-2.4, -3.5],
    [2.7, -3.5],
    [2.7, -6.6],
    [1.3, -8.1],
    [-1, -8.1],
    [-2.4, -6.3],
  ];
  const nave: Flat = [
    [-3.6, 5.8],
    [4.5, 5.8],
    [4.5, -4],
    [-3.6, -4],
  ];
  const cx = 0.45;
  const ridge = 7.5;
  const shingle = 0x6c655d;
  const brown = 0x4a3226;
  const spire = (r0: number, y0: number, r1: number, y1: number): Geo =>
    at(column(r0, r1, y1 - y0, brown, 8), cx, y0, 3.9, Math.PI / 8);
  const end: Point = [cx, ridge - 0.5, -4.4];
  const over: Point = [cx, ridge - 0.5, -3];
  const parts: Geo[] = [
    walls(nave, -4, 3.1, WHITE),
    walls(apse, -5, 3.6, WHITE),
    ...[5.8, -3.7].map((z) =>
      slab(
        [
          [-4.05, 0],
          [4.05, 0],
          [0, 4.25],
        ],
        0.3,
        WHITE,
      ).translate(cx, 3.1, z),
    ),
    at(pitched(10.2, 4.75, 8.95, shingle), cx, 2.85, 0.95, Math.PI / 2),
    roof(grow(apse, 0.35), 3.5, [over, over, end, end, end, end], shingle),
    // sacristy with a lean-to roof on the road side
    walls(
      [
        [2.6, -3.3],
        [5.3, -3.3],
        [5.3, -6.9],
        [2.6, -6.9],
      ],
      -5,
      2.2,
      WHITE,
    ),
    faces(
      [
        [2.5, 3.5, -3],
        [5.6, 2.1, -3],
        [5.6, 2.1, -7.2],
        [2.5, 3.5, -3],
        [5.6, 2.1, -7.2],
        [2.5, 3.5, -7.2],
        [2.6, 2.1, -3.3],
        [5.3, 2.1, -3.3],
        [2.6, 3.4, -3.3],
      ],
      shingle,
    ),
    box(0.1, 1, 0.9, PAINT.glass).translate(5.31, 0.5, -5.1),
    // clock
    at(disc(0.95, 0x8f8a80), cx, 4.7, 5.72),
    at(disc(0.8, 0xf0ece0), cx, 4.7, 5.78),
    at(box(0.09, 0.66, 0.06, DARK), cx, 4.7, 6),
    at(box(0.5, 0.09, 0.06, DARK), cx + 0.22, 4.66, 6),
    ...repeat(12, (i) => {
      const a = (i * Math.PI) / 6;
      return box(0.08, 0.13, 0.05, DARK).translate(cx + 0.68 * Math.sin(a), 4.64 + 0.68 * Math.cos(a), 6);
    }),
    // door and window beside the road, window to the hill
    box(0.14, 2, 1, PAINT.darkWood).translate(4.5, -1.1, 3.6),
    box(0.1, 1.2, 0.9, PAINT.glass).translate(4.51, 0.9, 0.6),
    box(0.1, 1.1, 0.9, PAINT.glass).translate(2.72, 1.2, -7),
    // belfry: four posts, bell, braces
    ...[-0.72, 0.72].flatMap((x) =>
      [-0.72, 0.72].map((z) => box(0.24, 3.4, 0.24, brown).translate(cx + x, 6.6, 3.9 + z)),
    ),
    box(1.9, 1.1, 1.9, brown).translate(cx, 6.5, 3.9),
    ...[-0.72, 0.72].flatMap((k) => [
      box(1.7, 0.14, 0.14, brown).translate(cx, 8.35, 3.9 + k),
      box(0.14, 0.14, 1.7, brown).translate(cx + k, 8.35, 3.9),
    ]),
    turned(
      [
        [0.48, 0],
        [0.4, 0.2],
        [0.28, 0.6],
        [0, 0.75],
      ],
      0x7a6236,
      12,
    ).translate(cx, 8.75, 3.9),
    spire(1.55, 9.75, 1.15, 10.25),
    spire(1.15, 10.25, 0.72, 11.6),
    spire(0.72, 11.6, 0.06, 15),
    ...cross(cx, 14.9, 3.9, 1.2, DARK),
  ];
  return model(parts);
}

/** Wall of the churchyard in Sedrun (x, ground, z), seen from the church. */
const YARD: readonly Point[] = [
  [3.6, -0.9, -25.9],
  [21.1, -2.1, -23.4],
  [36.3, -4.2, -21.5],
  [52.7, -5.9, -19.2],
  [53.2, -4.4, -2.4],
  [53.9, -3.8, 13.8],
  [35.8, -3.2, 17.9],
  [17.7, -1.2, 22.2],
];

/** Parish church of Sedrun: Romanesque stone tower in front of a white baroque church; +z is the west front. */
function sedrun(): THREE.Object3D {
  const stone = 0x8d8170;
  const light = 0xa79b87;
  const slate = 0x383b40;
  const cx = 1.55;
  const eaves = 10.4;
  const top = 18.3;
  const nave: Flat = [
    [-6.3, 11.7],
    [9.4, 11.7],
    [9.4, -13],
    [-6.3, -13],
  ];
  const choir: Flat = [
    [-4.5, -12.5],
    [7.2, -12.5],
    [7.1, -17.8],
    [4.4, -21],
    [-1.5, -21],
    [-4.5, -17.6],
  ];
  const r0: Point = [cx, top - 1.2, -11];
  const r1: Point = [cx, top - 1.2, -15.6];
  const parts: Geo[] = [
    walls(nave, -4, eaves, WHITE),
    walls(choir, -4, eaves, WHITE),
    ...[11.7, -12.7].map((z) =>
      slab(
        [
          [-7.85, 0],
          [7.85, 0],
          [0, 7.5],
        ],
        0.3,
        WHITE,
      ).translate(cx, eaves, z),
    ),
    at(pitched(25.4, top - eaves + 0.3, 17, slate), cx, eaves - 0.25, -0.65, Math.PI / 2),
    roof(grow(choir, 0.5), eaves - 0.1, [r0, r0, r1, r1, r1, r1], slate),
    // side chapels like a transept
    ...[-1, 1].flatMap((s) => {
      const x = s < 0 ? -7.4 : 10.7;
      return [
        box(2.8, eaves + 3.6, 9, WHITE).translate(x, -4, -5.4),
        at(
          slab(
            [
              [-4.5, 0],
              [4.5, 0],
              [0, 5.2],
            ],
            0.3,
            WHITE,
          ),
          x + s * 1.4,
          eaves - 0.4,
          -5.4,
          (s * Math.PI) / 2,
        ),
        pitched(8, 5.7, 10, slate).translate(x - s * 2.3, eaves - 0.6, -5.4),
        at(box(1.2, 3, 0.1, PAINT.glass), x + s * 1.42, 4.6, -5.4, (s * Math.PI) / 2),
        at(disc(0.7, PAINT.glass), x + s * 1.3, 10.6, -5.4, (s * Math.PI) / 2),
      ];
    }),
    // sacristies beside the choir
    box(4.9, 10, 6, WHITE).translate(9.6, -4, -13),
    at(pitched(6.6, 2, 5.6, slate), 9.6, 5.9, -13, Math.PI / 2),
    box(4.6, 11.5, 6.6, WHITE).translate(-6.8, -4, -12.4),
    at(pitched(7.2, 2.4, 5.4, slate), -6.8, 7.4, -12.4, Math.PI / 2),
    // west front: oculus, blind arch, cornices
    at(disc(1.15, TRIM), cx + 1.2, 9, 11.56),
    at(disc(0.9, DARK), cx + 1.2, 9, 11.64),
    at(disc(0.45, DARK), cx, 15.2, 11.58),
    at(frame(9.2, 12.4, 0.35, TRIM, 0.3, 14), cx + 1.2, 2, 11.84),
    // porch
    box(10.7, 7.9, 6, WHITE).translate(4.4, -4, 14.7),
    hip(11.9, 2.9, 11, 5, slate).translate(4.4, 3.85, 13),
    at(arched(2.2, 3.1, DARK), 4.6, 0, 17.76),
    at(frame(2.2, 3.1, 0.3, TRIM), 4.6, 0, 17.82),
    at(arched(1.8, 2.7, DARK), 9.82, 0, 14.7, Math.PI / 2),
    // small turret on the choir
    box(1, 3, 1, slate).translate(cx, 16.6, -11.8),
    at(column(0.95, 0, 4.4, slate, 4), cx, 19.5, -11.8, Math.PI / 4),
    ...cross(cx, 23.7, -11.8, 0.9),
    ...cross(cx, top + 0.2, 11.6, 1.2, DARK),
  ];
  for (const s of [-1, 1])
    for (const z of [8.6, 2.6]) {
      const x = s < 0 ? -6.3 : 9.4;
      parts.push(at(arched(1.3, 3.2, PAINT.glass), x + s * 0.06, 4.4, z, (s * Math.PI) / 2));
      parts.push(at(disc(0.65, PAINT.glass), x, 9.2, z, (s * Math.PI) / 2));
      parts.push(box(0.3, eaves + 4, 0.8, TRIM).translate(x, -4, z + 2.6));
    }
  // tower
  const [tx, tz, h] = [-3.7, 15.4, 4.9];
  const wall = h / 2;
  parts.push(
    box(h, 25.4, h, stone).translate(tx, -4, tz),
    ...repeat(4, (i) => {
      const a = (i * Math.PI) / 2;
      const side = (g: Geo, x: number, y: number, out: number): Geo =>
        g
          .translate(x, y, wall + out)
          .rotateY(a)
          .translate(tx, 0, tz);
      return [
        // blind niche with small round arches
        ...[-1, 1].map((s) => side(box(0.55, 4.6, 0.3, light), s * 2.12, 6, 0)),
        side(box(4.6, 0.5, 0.3, light), 0, 10.55, 0),
        ...repeat(5, (k) => side(frame(0.5, 0.62, 0.1, light, 0.3, 5), (k - 2) * 0.72, 9.95, 0.14)),
        side(box(0.3, 1.5, 0.1, DARK), 0, 3.5, 0),
        // clock
        side(disc(1.32, 0x1f2f45, 0.2, 24), 0, 15.2, -0.1),
        side(disc(0.85, 0x3f6f9c, 0.2, 24), 0, 15.2, -0.06),
        ...repeat(12, (k) => {
          const b = (k * Math.PI) / 6;
          return side(
            box(0.13, 0.26, 0.06, PAINT.gold),
            1.08 * Math.sin(b),
            15.07 + 1.08 * Math.cos(b),
            0.14,
          );
        }),
        side(box(0.1, 1, 0.05, PAINT.gold), 0, 15.2, 0.19),
        side(box(0.62, 0.1, 0.05, PAINT.gold), -0.28, 15.15, 0.19),
        // coupled belfry windows
        side(box(3, 0.2, 0.36, light), 0, 17.2, 0),
        ...[-0.62, 0.62].map((x) => side(arched(0.95, 2, DARK, 0.2), x, 17.45, 0.05)),
        ...[-0.62, 0.62].map((x) => side(frame(0.95, 2, 0.16, light, 0.3, 6), x, 17.45, 0.1)),
        // gablet with its little roof
        side(
          slab(
            [
              [-wall, 0],
              [wall, 0],
              [0, 3],
            ],
            0.3,
            stone,
          ),
          0,
          21.4,
          0,
        ),
        side(at(pitched(2.6, 3.3, h + 0.5, slate), 0, 0, 0, Math.PI / 2), 0, 21.35, -1.15),
        side(box(0.35, 0.9, 0.1, DARK), 0, 21.8, 0.02),
        side(bar([0, 0, 0], [0, 1.4, 0], 0.07, slate, 5), wall, 21.4, 0),
        side(disc(0.17, PAINT.gold, 0.3, 8), wall, 22.8, -0.15),
      ];
    }),
    box(h + 0.5, 0.35, h + 0.5, light).translate(tx, 21.1, tz),
    box(h + 0.3, 0.25, h + 0.3, light).translate(tx, 13, tz),
    at(column(2.45, 1.5, 3.4, slate, 8), tx, 21.4, tz, Math.PI / 8),
    at(column(1.5, 0.05, 10.2, slate, 8), tx, 24.8, tz, Math.PI / 8),
    turned(
      [
        [0, 0],
        [0.25, 0.25],
        [0, 0.5],
      ],
      PAINT.gold,
      8,
    ).translate(tx, 34.8, tz),
    ...cross(tx, 35.2, tz, 1.6),
  );
  for (let i = 0; i + 1 < YARD.length; i++) {
    const [ax, ay, az] = YARD[i]!;
    const [bx, by, bz] = YARD[i + 1]!;
    const len = Math.hypot(bx - ax, bz - az);
    const side: Flat = [
      [0, ay - 2],
      [len, by - 2],
      [len, by + 1.1],
      [0, ay + 1.1],
    ];
    parts.push(at(slab(side, 0.5, PAINT.limestone), ax, 0, az, Math.atan2(az - bz, bx - ax)));
  }
  const church = model(parts);
  // the origin of the landmark lies between the church and its churchyard
  church.geometry.translate(-17.2, 0, 4.7);
  return church;
}

/** Feet of the piers of the Bugnei viaduct (x, z) and the height of the ground there. */
const PIERS: readonly Point[] = [
  [-53.2, 21.8, 21.8],
  [-42.5, 16.4, 13],
  [-30.7, 5.6, 5.9],
  [-17.9, -0.3, 0.4],
  [-4.6, -0.3, -3.3],
  [9.2, 3.2, -5],
  [23.1, 6.8, -4.7],
  [36.8, 11.3, -2.7],
  [50.3, 17.5, 0.5],
  [63.7, 22.3, 4.2],
];

/** Curved stone railway viaduct with nine arches; +z looks to the road. */
function bugnei(): THREE.Object3D {
  const stone = 0x8f887b;
  const edge = 0xa8a192;
  const deck = 23.6;
  const deep = 4;
  const parts: Geo[] = [];
  const turns: number[] = [];
  for (let i = 0; i + 1 < PIERS.length; i++) {
    const [ax, , az] = PIERS[i]!;
    const [bx, , bz] = PIERS[i + 1]!;
    const len = Math.hypot(bx - ax, bz - az);
    const turn = Math.atan2(az - bz, bx - ax);
    turns.push(turn);
    const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
    const put = (g: Geo, y: number, off = 0): Geo =>
      g.translate(0, y, off).rotateY(turn).translate(mx, 0, mz);
    const w = len - 2.3;
    const spring = deck - 1 - w / 2;
    const half = len / 2;
    const bow = arc(w, w / 2, 14).reverse();
    parts.push(
      put(
        slab([[-half, 0], ...bow, [half, 0], [half, deck - spring], [-half, deck - spring]], deep, stone),
        spring,
        deep / 2,
      ),
      put(frame(w - 0.02, w / 2, 0.65, edge, 0.3, 14), spring, deep / 2 + 0.1),
      put(frame(w - 0.02, w / 2, 0.65, edge, 0.3, 14), spring, -deep / 2 + 0.2),
      put(box(len + 0.25, 0.45, deep + 0.8, edge), deck),
      put(box(len + 0.15, 0.3, 2.9, 0x6f6a62), deck + 0.45),
      put(box(len + 0.1, 0.16, 0.1, 0x5b4a3e), deck + 0.75, 0.5),
      put(box(len + 0.1, 0.16, 0.1, 0x5b4a3e), deck + 0.75, -0.5),
    );
    for (const s of [-1, 1]) {
      for (const y of [1, 1.5]) parts.push(put(box(len + 0.2, 0.06, 0.06, PAINT.steel), deck + y, s * 2.25));
      for (let k = 0; k < 6; k++)
        parts.push(
          put(
            box(0.08, 1.15, 0.08, PAINT.steel).translate(-half + ((k + 0.5) * len) / 6, 0, 0),
            deck + 0.4,
            s * 2.25,
          ),
        );
    }
  }
  PIERS.forEach(([x, ground, z], i) => {
    const turn = ((turns[i - 1] ?? turns[i]!) + (turns[i] ?? turns[i - 1]!)) / 2;
    const foot = Math.min(ground, 16) - 3;
    const high = 16.9 - foot;
    const [t, b] = [1.22, 1.22 + high * 0.035];
    const put = (g: Geo): Geo => g.rotateY(turn).translate(x, 0, z);
    parts.push(
      put(
        slab(
          [
            [-b, 0],
            [b, 0],
            [t, high],
            [-t, high],
          ],
          deep + 0.5,
          stone,
        ).translate(0, foot, deep / 2 + 0.25),
      ),
      put(box(2.9, 0.4, deep + 0.9, edge).translate(0, 16.7, 0)),
      put(box(1.5, deck - 17.1, deep + 0.36, stone).translate(0, 17.1, 0)),
    );
    // masts of the overhead line on every third pier
    if (i % 3 === 0)
      parts.push(
        put(box(0.22, 7, 0.22, 0x5d6468).translate(0, deck + 0.3, -2.1)),
        put(box(0.1, 0.1, 2.3, 0x5d6468).translate(0, deck + 6.4, -1)),
      );
  });
  return model(parts);
}

/** Abbey of Disentis: long south wing and the church with two onion towers; +z looks over the village. */
function disentis(): THREE.Object3D {
  const south = 0x6f4731;
  const orange = 0x834729;
  const brown = 0x5e4632;
  const dome = 0x3f4a47;
  const plaster = 0xdcd8cc;
  const base = -3.5;
  const parts: Geo[] = [
    // south wing
    box(93.4, 26.5, 15.7, plaster).translate(-22.3, -11, 17.9),
    hip(94.6, 5.2, 17, 80, south).translate(-22.3, 15.35, 17.9),
    // west, north and middle wings around the two courtyards
    box(12.4, 27.5, 41, plaster).translate(-61.8, -11, -9),
    at(gable(42, 5, 13.6, orange), -61.8, 16.4, -9, Math.PI / 2),
    box(92, 31, 20.6, plaster).translate(-22, -11, -19.4),
    hip(93.4, 6, 22, 73, orange).translate(-22, 19.9, -19.4),
    box(16, 27, 20, plaster).translate(-23, -11, 0.5),
    at(gable(20, 5, 17, orange), -23, 15.9, 0.5, Math.PI / 2),
    // stair turret in the courtyard
    column(3.6, 3.6, 22, plaster, 8).translate(-9.5, -3, 7.6),
    column(4.1, 0, 4, orange, 8).translate(-9.5, 19, 7.6),
    // nave
    box(26.6, 25.5, 54, WHITE).translate(37.7, -11, -7),
    at(pitched(54.2, 9.2, 28, brown), 37.7, 14.4, -7, Math.PI / 2),
    ...[-33.6, 18].map((z) =>
      slab(
        [
          [-13.3, 0],
          [13.3, 0],
          [0, 8.7],
        ],
        0.3,
        WHITE,
      ).translate(37.7, 14.5, z),
    ),
    box(27.2, 0.5, 54.4, TRIM).translate(37.7, 13.9, -7),
    // terrace with its retaining walls
    box(122, 13, 11, 0x7d786c).translate(-9, -16.6, 31.4),
    box(121, 0.2, 10, 0x5d7a3c).translate(-9, -3.6, 31.2),
    box(122, 0.9, 0.5, 0x8c877a).translate(-9, -3.5, 36.6),
    box(122.6, 0.35, 0.9, 0x9a9587).translate(-9, -2.6, 36.6),
    box(6, 0.25, 9.6, 0xb5afa0).translate(37.7, -3.6, 31.4),
  ];
  // five rows of twenty windows, string courses, red flowers
  for (let row = 0; row < 5; row++) {
    const y = -1.9 + row * 3.55;
    parts.push(box(93.6, 0.16, 0.24, TRIM).translate(-22.3, y - 0.75, 25.75));
    for (let k = 0; k < 20; k++) {
      const x = -66.3 + k * 4.63;
      parts.push(box(1.15, 1.7, 0.12, PAINT.glass).translate(x, y, 25.76));
      if (row > 0 && row < 4 && (k * 7 + row * 5) % 3)
        parts.push(box(1.2, 0.3, 0.3, 0xa82a1c).translate(x, y - 0.3, 25.92));
    }
    for (let k = 0; k < 3; k++)
      parts.push(box(0.12, 1.7, 1.15, PAINT.glass).translate(-69.02, y, 13.4 + k * 4.5));
    if (row > 0)
      for (let k = 0; k < 8; k++)
        parts.push(box(0.12, 1.7, 1.15, PAINT.glass).translate(-68.02, y + 0.4, -26 + k * 4.4));
  }
  parts.push(...repeat(4, (i) => box(0.18, 19, 0.2, 0x8a8478).translate(-52.6 + i * 23.2, -3.6, 25.86)));
  for (const x of [-35.3, -3]) {
    parts.push(
      slab(
        [
          [-2.5, 0],
          [2.5, 0],
          [2.5, 0.9],
          [0, 3.2],
          [-2.5, 0.9],
        ],
        0.4,
        WHITE,
      ).translate(x, 15.5, 25.9),
      at(pitched(6.5, 2.6, 5.8, south), x, 16.3, 22.9, Math.PI / 2),
      at(arched(0.9, 1.5, PAINT.glass), x, 16, 25.96),
    );
  }
  // long side of the nave towards the east
  for (let k = 0; k < 9; k++) {
    const z = 14.5 - k * 5.7;
    parts.push(
      at(arched(1.5, 3.3, PAINT.glass), 51.06, 0.8, z, Math.PI / 2),
      at(arched(1.5, 3.6, PAINT.glass), 51.06, 7.4, z, Math.PI / 2),
      at(disc(0.6, PAINT.glass), 50.9, 12.5, z, Math.PI / 2),
      box(0.4, 25, 0.9, TRIM).translate(51, -11, z - 2.85),
    );
  }
  // church front
  const front = 26.5;
  parts.push(
    box(26.4, 25, 8.4, WHITE).translate(37.9, -11, front - 4.2),
    box(27.4, 0.55, 9.2, TRIM).translate(37.9, 3.6, front - 4.2),
    box(27.2, 0.5, 9, TRIM).translate(37.9, 13, front - 4.2),
    box(28, 0.6, 9.8, WHITE).translate(37.9, 13.9, front - 4.2),
    // gable between the towers with its painting
    slab(
      [
        [-5, 0],
        [5, 0],
        [4.2, 1.4],
        [3.9, 5],
        [4.3, 5.2],
        [0, 8.6],
        [-4.3, 5.2],
        [-3.9, 5],
        [-4.2, 1.4],
      ],
      1.2,
      WHITE,
    ).translate(37.9, 14.5, front - 0.3),
    box(5, 3.4, 0.14, 0xa48a68).translate(37.9, 15.5, front - 0.26),
    box(4.2, 2.6, 0.14, 0x8c6f5a).translate(37.9, 15.9, front - 0.2),
    box(8.8, 0.35, 0.4, TRIM).translate(37.9, 19.5, front - 0.2),
    bar([33.4, 19.75, front - 0.1], [37.9, 23.3, front - 0.1], 0.22, TRIM),
    bar([42.4, 19.75, front - 0.1], [37.9, 23.3, front - 0.1], 0.22, TRIM),
    ...cross(37.9, 23.1, front - 0.9, 1.5),
    // portal
    at(box(4, 5.4, 0.5, TRIM), 37.9, base, front),
    at(box(4.8, 0.5, 0.9, TRIM), 37.9, base + 5.4, front),
    at(arched(2.3, 4.3, PAINT.darkWood), 37.9, base, front + 0.32),
  );
  const columns = [25.3, 32.5, 34.6, 41.2, 43.3, 50.5];
  for (const x of columns) {
    parts.push(box(0.95, 7.1, 0.4, TRIM).translate(x, base, front + 0.05));
    parts.push(box(0.95, 8.9, 0.4, TRIM).translate(x, 4.1, front + 0.05));
  }
  for (const x of [28.9, 33.55, 37.9, 42.25, 46.9]) {
    const w = x === 28.9 || x === 46.9 ? 1.6 : 1;
    if (x !== 37.9) parts.push(at(arched(w, 3.6, PAINT.glass), x, base + 2, front + 0.06));
    parts.push(
      at(arched(w + 0.2, 4, PAINT.glass), x, 6.4, front + 0.06),
      at(frame(w + 0.2, 4, 0.22, TRIM), x, 6.4, front + 0.12),
    );
  }
  for (const tx of [28.9, 46.9]) {
    const tz = front - 4.1;
    parts.push(
      box(7.6, 11.8, 7.6, WHITE).translate(tx, 14.4, tz),
      box(8.7, 0.6, 8.7, TRIM).translate(tx, 26, tz),
      box(8.1, 0.4, 8.1, WHITE).translate(tx, 25.65, tz),
      at(column(3.45, 3.45, 4.7, WHITE, 8), tx, 26.5, tz, Math.PI / 8),
      at(column(3.95, 3.95, 0.5, TRIM, 8), tx, 31, tz, Math.PI / 8),
      turned(
        [
          [3.7, 0],
          [3.05, 0.45],
          [3.35, 1.3],
          [3.6, 2.3],
          [3.45, 3.3],
          [2.75, 4.3],
          [1.6, 5.1],
          [0.85, 5.8],
          [0.5, 6.6],
          [0.14, 8.8],
        ],
        dome,
        20,
      ).translate(tx, 31.5, tz),
      turned(
        [
          [0, 0],
          [0.45, 0.45],
          [0, 0.9],
        ],
        PAINT.gold,
        10,
      ).translate(tx, 40.1, tz),
      ...cross(tx, 40.9, tz, 2.2),
      ...repeat(4, (i) => {
        const a = (i * Math.PI) / 2;
        const side = (g: Geo, x: number, y: number, out: number): Geo =>
          g.translate(x, y, out).rotateY(a).translate(tx, 0, tz);
        return [
          side(arched(1.9, 4, 0x8e2f22), 0, 20, 3.86),
          side(frame(1.9, 4, 0.25, TRIM), 0, 20, 3.94),
          side(box(1.2, 1.9, 0.1, PAINT.glass), 0, 15.9, 3.83),
          ...[-3.3, 3.3].map((x) => side(box(0.75, 11, 0.3, TRIM), x, 14.6, 3.75)),
          side(arched(1.4, 2.9, 0x8e2f22), 0, 27.4, 3.26),
          side(frame(1.4, 2.9, 0.2, TRIM), 0, 27.4, 3.32),
        ];
      }),
    );
  }
  return model(parts);
}

export const LANDMARKS: RouteLandmark[] = [
  {
    name: 'Kapelle Mariahilf',
    e: 2688803,
    n: 1165334,
    facing: 150,
    replaceM: 12,
    clearM: 20,
    build: mariahilf,
  },
  {
    name: 'Leuchtturm Rheinquelle',
    e: 2694328.4,
    n: 1168216.1,
    facing: 21.7,
    replaceM: 10,
    clearM: 13,
    build: lighthouse,
  },
  {
    // a good metre further from the road than in reality, because the road of the world is wider there
    name: 'Kapelle St. Nikolaus Tschamut',
    e: 2697312.7,
    n: 1167977.5,
    facing: 217,
    clearM: 9,
    build: tschamut,
  },
  {
    name: 'Baselgia Sogn Vigeli Sedrun',
    e: 2702283,
    n: 1170680,
    facing: 247,
    lift: 1.2,
    replaceM: 32,
    clearM: 40,
    build: sedrun,
  },
  {
    name: 'Bugnei-Viadukt',
    e: 2702982,
    n: 1171080,
    facing: 200,
    clearM: 60,
    build: bugnei,
  },
  {
    name: 'Kloster Disentis',
    e: 2708380,
    n: 1173818,
    facing: 150.5,
    replaceM: 60,
    clearM: 72,
    build: disentis,
  },
];
