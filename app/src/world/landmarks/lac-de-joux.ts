/** Landmarks around the Lac de Joux, clockwise from Le Sentier: Le Lieu, Le Pont, L'Abbaye, Les Bioux. */
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { bar, box, column, gable, model, paint, PAINT, repeat, slab, turned } from './kit';
import type { RouteLandmark } from './types';

type Geo = THREE.BufferGeometry;
type Flat = readonly (readonly [number, number])[];
type P3 = readonly [number, number, number];

const DARK = 0x23282c;
const COPPER = 0x5d7068;
const PALE = 0xbdb9ac;

const mirror = (l: readonly P3[]): P3[] =>
  l.flatMap(([x, y, z]): P3[] => [
    [x, y, z],
    [-x, y, z],
  ]);

/** Convex body around points. */
const hull = (pts: readonly P3[], colour: number): Geo =>
  paint(new ConvexGeometry(pts.map((p) => new THREE.Vector3(...p))), colour);

/** Body of revolution with flat faces; the radius is measured to the middle of a face, one face looks to +z. */
function faceted(profile: Flat, sides: number, colour: number): Geo {
  const k = 1 / Math.cos(Math.PI / sides);
  const g = turned(
    profile.map(([r, y]) => [r * k, y] as const),
    colour,
    sides,
  );
  g.computeVertexNormals();
  return g.rotateY(Math.PI / sides);
}

/** Walls over a plan given in x/z, from y0 to y1. */
const prism = (plan: Flat, y0: number, y1: number, colour: number): Geo =>
  slab(
    plan.map(([x, z]) => [x, -z] as const),
    y1 - y0,
    colour,
  )
    .rotateX(-Math.PI / 2)
    .translate(0, y1, 0);

/** Roof faces from the edges of a plan (x/z) at height y0 up to a ridge along x. */
function roof(
  plan: Flat,
  y0: number,
  ridge: readonly [number, number, number],
  y1: number,
  colour: number,
): Geo {
  const [xa, xb, z] = ridge;
  const pos: number[] = [];
  const end = (x: number) => (Math.abs(x - xa) < Math.abs(x - xb) ? xa : xb);
  plan.forEach(([x0, z0], i) => {
    const [x1, z1] = plan[(i + 1) % plan.length]!;
    const [a, b] = [end(x0), end(x1)];
    pos.push(x0, y0, z0, x1, y0, z1, b, y1, z);
    if (a !== b) pos.push(x0, y0, z0, b, y1, z, a, y1, z);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return paint(g, colour);
}

/** Window or door with a round or pointed head, standing on y = 0. */
function arch(w: number, h: number, colour: number, pointed = false, depth = 0.12): Geo {
  const r = w / 2;
  const top: [number, number][] = pointed
    ? [
        [r, h - w],
        [r * 0.72, h - w * 0.45],
        [0, h],
        [-r * 0.72, h - w * 0.45],
        [-r, h - w],
      ]
    : Array.from({ length: 9 }, (_, i) => [
        r * Math.cos((i * Math.PI) / 8),
        h - r + r * Math.sin((i * Math.PI) / 8),
      ]);
  return slab([[-r, 0], [r, 0], ...top], depth, colour);
}

/** Arched window with a stone surround; its back is at z = 0. */
const framed = (w: number, h: number, glass: number, frame: number, pointed = false): Geo[] => [
  arch(w + 0.44, h + 0.4, frame, pointed, 0.2).translate(0, -0.2, 0.08),
  arch(w, h, glass, pointed, 0.2).translate(0, 0, 0.13),
];

/** Dial of bars and two hands, centre at the origin. */
const clock = (r: number, colour: number): Geo[] => [
  ...repeat(12, (i) =>
    box(r * 0.11, r * 0.3, 0.08, colour)
      .translate(0, r * 0.72, 0)
      .rotateZ((i * Math.PI) / 6),
  ),
  box(r * 0.12, r * 0.55, 0.06, colour)
    .translate(0, 0, 0.05)
    .rotateZ(1.05),
  box(r * 0.1, r * 0.78, 0.06, colour)
    .translate(0, 0, 0.05)
    .rotateZ(-0.35),
];

/** Turns parts made for the +z side to the sides of a square tower (1 = +x, 2 = −z, 3 = −x). */
const sides = (list: readonly number[], part: (k: number) => Geo[]): Geo[] =>
  list.flatMap((k) => part(k).map((g) => g.rotateY((k * Math.PI) / 2)));

const at = (list: readonly Geo[], x: number, y: number, z: number): Geo[] =>
  list.map((g) => g.translate(x, y, z));

/** Single blocks of other shades in a masonry wall that looks to +z. */
function stones(n: number, w: number, y0: number, y1: number, z: number, seed: number): Geo[] {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const tones = [0xb4afa2, 0x9a968c, 0xa69e8d, 0xafaba0];
  return repeat(n, (i) => {
    const l = 0.45 + rnd() * 0.7;
    const course = y0 + Math.floor(rnd() * ((y1 - y0) / 0.42)) * 0.42;
    return box(l, 0.34, 0.1, tones[i % 4]!).translate((rnd() - 0.5) * (w - l - 0.1), course, z);
  });
}

/** Weathercock on a rod that starts at y = 0. */
const cock = (h: number, colour: number): Geo[] => [
  column(0.07, 0.04, h, DARK, 6),
  slab(
    [
      [-0.5, 0.15],
      [-0.1, 0],
      [0.25, 0.1],
      [0.3, 0.55],
      [0.5, 0.6],
      [0.28, 0.85],
      [0.1, 0.45],
      [-0.25, 0.4],
      [-0.5, 0.75],
    ],
    0.06,
    colour,
  ).translate(0, h, 0),
];

/** Le Lieu: octagon-ended nave under a big slate roof and the tower of its own beside the main street. */
function templeDuLieu(): THREE.Object3D {
  const wall = 0xd2c6a0;
  const eaves: Flat = [
    [-1.8, 5.7],
    [16.8, 5.7],
    [20.9, 1.5],
    [20.9, -8.4],
    [16.9, -12.5],
    [2.3, -12.5],
    [-1.8, -8.2],
  ];
  const plan: Flat = [
    [-1.7, 5.2],
    [16.5, 5.2],
    [20.4, 1.3],
    [20.4, -8.2],
    [16.7, -12],
    [2.5, -12],
    [-1.7, -7.9],
  ];
  const win = () => framed(1.35, 3.1, PAINT.glass, PALE);
  const tower: Geo[] = [
    box(7.1, 6.3, 7.1, 0xa9a59a).translate(0, -3, 0),
    box(7.25, 0.2, 7.25, PALE).translate(0, 3.2, 0),
    box(6.8, 9, 6.8, wall).translate(0, 3.2, 0),
    box(7, 0.25, 7, PALE).translate(0, 6.3, 0),
    box(7.1, 0.28, 7.1, PALE).translate(0, 11.9, 0),
    box(6.75, 2, 6.75, 0xaaa798).translate(0, 12, 0),
    box(7.5, 0.35, 7.5, 0x2b2f2d).translate(0, 13.8, 0),
    box(7.9, 0.3, 7.9, 0x343b38).translate(0, 14.15, 0),
    // corner stones
    ...repeat(4, (i) => {
      const [sx, sz] = [i % 2 ? 1 : -1, i < 2 ? 1 : -1];
      return repeat(11, (k) =>
        box(k % 2 ? 1.15 : 0.7, 0.72, k % 2 ? 0.7 : 1.15, k % 3 ? PALE : 0xaaa69a).translate(
          sx * (3.46 - (k % 2 ? 0.575 : 0.35)),
          3.5 + k * 0.76,
          sz * (3.46 - (k % 2 ? 0.35 : 0.575)),
        ),
      );
    }),
    ...sides([0, 1, 2, 3], (k) => [
      ...stones(22, 7, -0.4, 3, 3.54, 77 + k * 13),
      ...at(
        [...at(framed(0.95, 2, DARK, PALE), -0.62, 0, 0), ...at(framed(0.95, 2, DARK, PALE), 0.62, 0, 0)],
        0,
        8.9,
        3.4,
      ),
      ...repeat(4, (i) => box(0.95, 1.25, 0.12, DARK).translate(-2.4 + i * 1.6, 12.4, 3.36)),
    ]),
    // the clock looks along the main street
    ...at(clock(0.85, DARK), 0, 7.65, 3.46).map((g) => g.rotateY(-Math.PI / 2)),
    faceted(
      [
        [3.95, 0],
        [2.9, 1.1],
        [1.9, 2.2],
      ],
      4,
      0x727a6e,
    ).translate(0, 14.45, 0),
    faceted(
      [
        [2.35, 0],
        [1.75, 2.2],
        [0.2, 9.4],
      ],
      8,
      0x414a46,
    ).translate(0, 15.3, 0),
    column(0.2, 0.12, 2, COPPER, 8).translate(0, 24.5, 0),
    turned(
      [
        [0, 0],
        [0.26, 0.22],
        [0, 0.48],
      ],
      COPPER,
      8,
    ).translate(0, 26.2, 0),
    ...at(cock(2.3, DARK), 0, 26.5, 0),
  ];
  return model([
    prism(plan, -4, 5.2, wall),
    prism(
      plan.map(([x, z]) => [x + (x > 9 ? 0.06 : 0), z + (z > 0 ? 0.06 : -0.06)] as const),
      -4,
      0.8,
      0xa09c90,
    ),
    prism(eaves, 5.05, 5.3, 0x6e6a60),
    roof(eaves, 5.3, [-1.8, 11, -3.4], 10.4, 0x58585a),
    bar([-1.8, 10.42, -3.4], [11, 10.42, -3.4], 0.1, 0x80868a),
    ...(
      [
        [16.8, 5.7],
        [20.9, 1.5],
        [20.9, -8.4],
        [16.9, -12.5],
      ] as const
    ).map(([x, z]) => bar([11, 10.42, -3.4], [x, 5.36, z], 0.08, 0x80868a)),
    box(0.9, 2, 0.9, 0x8b8578).translate(7.5, 7.8, 2.2),
    ...repeat(4, (i) => at(win(), 1.6 + i * 4.3, 1.3, 5.2)),
    ...repeat(3, (i) =>
      at(
        win().map((g) => g.rotateY(Math.PI)),
        5 + i * 4.6,
        1.3,
        -12,
      ),
    ),
    ...at(
      win().map((g) => g.rotateY(Math.PI / 2)),
      20.4,
      1.3,
      -1.2,
    ),
    ...at(
      win().map((g) => g.rotateY(Math.PI / 2)),
      20.4,
      1.3,
      -5.7,
    ),
    ...at(
      win().map((g) => g.rotateY(Math.PI / 4)),
      18.45,
      1.3,
      3.25,
    ),
    ...at(
      win().map((g) => g.rotateY((3 * Math.PI) / 4)),
      18.55,
      1.3,
      -10.1,
    ),
    // low link behind the tower
    box(4.6, 6, 4, wall).translate(-4.2, -2.5, -4.2),
    gable(5, 1.8, 4.5, 0x8a5138).translate(-4.2, 3.5, -4.2),
    ...at(tower, -5.7, 0, 1.6),
  ]);
}

/** Winged horse of 1959 standing in the lake, folded out of concrete planes. Looks to +z, its left is +x. */
function chevalAile(): THREE.Object3D {
  const light = 0xb9b6ab;
  const mid = 0xa9a69c;
  const wing = (s: number): Geo => {
    const edge: Flat = [
      [0.9, 5.4],
      [-0.5, 9],
      [-1.35, 9.15],
      [-1.4, 6.8],
      [-0.1, 3.8],
      [0.3, 4],
    ];
    return hull(
      edge.flatMap(([z, y]): P3[] => {
        const x = 0.5 + (y - 4) * 0.27;
        return [
          [s * (x - 0.12), y, z],
          [s * (x + 0.14), y - 0.05, z],
        ];
      }),
      s > 0 ? light : 0xb0aa94,
    );
  };
  return model([
    // plinth, wet near the water
    hull(
      mirror([
        [1.75, -2, 1.85],
        [1.75, -2, -1.75],
        [1.42, 0.6, 1.4],
        [1.42, 0.6, -1.42],
      ]),
      0x807b6c,
    ),
    hull(
      mirror([
        [1.42, 0.55, 1.4],
        [1.42, 0.55, -1.42],
        [0.95, 2.1, 0.95],
        [1, 2.1, -1.05],
      ]),
      mid,
    ),
    // haunches and tail
    hull(
      mirror([
        [0.78, 2.1, 0.62],
        [0.72, 2.1, -0.95],
        [0.85, 3, -0.95],
        [0.6, 3.2, 0.5],
        [0.45, 3.9, -0.45],
        [0.45, 3.8, 0.25],
      ]),
      light,
    ),
    hull(
      mirror([
        [0.2, 2.1, -0.8],
        [0.2, 2.1, -1.35],
        [0.12, 2.75, -1.25],
        [0.15, 3, -0.8],
      ]),
      mid,
    ),
    // trunk and chest
    hull(
      mirror([
        [0.5, 3.35, 0.3],
        [0.55, 3.5, -0.65],
        [0.7, 4.3, 1.1],
        [0.68, 4.6, -0.2],
        [0.3, 4.2, 1.35],
        [0.5, 5.5, 0.1],
        [0.55, 5.45, 1.1],
      ]),
      mid,
    ),
    // forelegs drawn up
    ...[-1, 1].flatMap((s) => {
      const leg = (l: readonly P3[], c: number) =>
        hull(
          l.map(([x, y, z]): P3 => [s * x, y, z]),
          c,
        );
      const up = s > 0 ? 0 : 0.18;
      return [
        leg(
          [
            [0.2, 5.4, 0.7],
            [0.85, 5.35, 0.5],
            [0.75, 4.5, 0.9],
            [0.3, 4.5, 1],
            [0.3, 5.3 + up, 1.95],
            [0.65, 5.3 + up, 1.9],
            [0.48, 4.85 + up, 1.95],
          ],
          light,
        ),
        leg(
          [
            [0.3, 5.35 + up, 2],
            [0.66, 5.35 + up, 1.95],
            [0.62, 4.9 + up, 1.75],
            [0.34, 4.9 + up, 1.75],
            [0.38, 4.35 + up, 1.6],
            [0.62, 4.35 + up, 1.6],
            [0.4, 4.4 + up, 1.35],
            [0.6, 4.4 + up, 1.35],
          ],
          mid,
        ),
      ];
    }),
    // neck, mane and raised head
    hull(
      mirror([
        [0.45, 5.3, 0.15],
        [0.45, 5.3, 1.05],
        [0.2, 6.75, 0.5],
        [0.2, 6.5, 1.05],
      ]),
      light,
    ),
    hull(
      [
        [0, 5.6, -0.1],
        [0.08, 6.1, 0.35],
        [-0.08, 6.1, 0.35],
        [0, 7.05, 0.3],
        [0.1, 6.7, 0.7],
        [-0.1, 6.7, 0.7],
      ],
      mid,
    ),
    hull(
      mirror([
        [0.24, 6.2, 0.75],
        [0.27, 6.8, 0.6],
        [0.24, 6.55, 1.15],
        [0.12, 7.25, 1.8],
        [0.12, 6.95, 1.85],
      ]),
      0x9c9686,
    ),
    wing(1),
    wing(-1),
  ]);
}

/** White neo-Gothic church above the crossroads of Le Pont; the needle spire stands at its southern end (+x). */
function templeDuPont(): THREE.Object3D {
  const white = 0xdedbd0;
  const stone = 0xc4c0b3;
  const slate = 0x585a5b;
  const eaves: Flat = [
    [7, 6.9],
    [7, -6.9],
    [-11.6, -6.9],
    [-16.3, -2.8],
    [-16.3, 2.9],
    [-11.6, 6.9],
  ];
  const plan: Flat = [
    [6.8, 6.3],
    [6.8, -6.3],
    [-11.3, -6.3],
    [-15.6, -2.6],
    [-15.6, 2.7],
    [-11.3, 6.3],
  ];
  const long = (): Geo[] => [
    ...repeat(5, (i) => at(framed(0.8, 2.8, 0x3a444a, stone, true), -9 + i * 3.25, 2.1, 6.3)),
    ...repeat(6, (i) =>
      hull(
        [-0.3, 0.3].flatMap((x): P3[] => [
          [x, -3, 6.2],
          [x, -3, 7.1],
          [x, 4.3, 6.9],
          [x, 5.2, 6.35],
          [x, 5.2, 6.2],
        ]),
        stone,
      ).translate(-10.6 + i * 3.25, 0, 0),
    ),
  ];
  const tower: Geo[] = [
    box(5.5, 11.4, 5.5, white).translate(0, -3, 0),
    box(5, 17, 5, white).translate(0, 0.4, 0),
    faceted(
      [
        [2.76, 0],
        [2.5, 0.5],
      ],
      4,
      stone,
    ).translate(0, 8.35, 0),
    box(5.3, 0.3, 5.3, 0xa0654a).translate(0, 17.1, 0),
    box(5.7, 0.35, 5.7, 0x7d4a36).translate(0, 17.4, 0),
    faceted(
      [
        [3.15, 0],
        [2.3, 0.75],
        [1.75, 1.7],
      ],
      4,
      slate,
    ).translate(0, 17.75, 0),
    faceted(
      [
        [1.75, 0],
        [1.4, 2.4],
        [0.16, 10.6],
      ],
      8,
      slate,
    ).translate(0, 18.9, 0),
    ...repeat(8, (i) =>
      faceted(
        [
          [0.24, 0],
          [0.2, 2.6],
          [0, 4.6],
        ],
        4,
        0x6a6c6c,
      )
        .translate(0, 19.2, 1.75)
        .rotateY(((i + 0.5) * Math.PI) / 4),
    ),
    column(0.17, 0.06, 2, 0xb9bcbc, 8).translate(0, 29.3, 0),
    turned(
      [
        [0, 0],
        [0.24, 0.2],
        [0, 0.42],
      ],
      0xb9bcbc,
      8,
    ).translate(0, 30.4, 0),
    ...at(cock(1.9, 0xc9cbc8), 0, 30.8, 0),
    ...sides([0, 1, 2, 3], () => [
      ...repeat(3, (i) => at([arch(0.42, 2.1, DARK, true)], -0.72 + i * 0.72, 12.2, 2.58)),
      box(2.5, 0.16, 0.16, stone).translate(0, 11.95, 2.56),
    ]),
    ...sides([0, 1], () => [...at(clock(0.95, DARK), 0, 15.75, 2.56)]),
    ...sides([0, 2], () => [
      box(0.3, 1.1, 0.12, DARK).translate(0, 5.6, 2.78),
      box(0.3, 1.1, 0.12, DARK).translate(0, 1.8, 2.78),
    ]),
  ];
  return model([
    prism(plan, -5, 6.3, white),
    prism(
      plan.map(([x, z]) => [x * 1.006, z * 1.015] as const),
      -5,
      0.7,
      0xa9a598,
    ),
    prism(eaves, 6.15, 6.35, 0x5e5148),
    roof(eaves, 6.35, [-10.6, 7, 0], 12.2, 0x6a574d),
    slab(
      [
        [-6.3, 6],
        [6.3, 6],
        [0, 11.75],
      ],
      0.2,
      white,
    )
      .rotateY(Math.PI / 2)
      .translate(7.12, 0, 0),
    ...long(),
    ...long().map((g) => g.scale(1, 1, -1)),
    ...[-1, 1].flatMap((s) =>
      at(
        framed(0.8, 2.8, 0x3a444a, stone, true).map((g) =>
          g.rotateY(-Math.PI / 2 + s * (Math.PI / 2 - 0.86)),
        ),
        -13.5,
        2.1,
        s * 4.5,
      ),
    ),
    arch(1.5, 2, PAINT.darkWood, true).translate(-2.5, -0.1, 6.42),
    // southern porch
    box(1.9, 5.6, 3, white).translate(10.9, -3, 0),
    gable(3.9, 1.5, 2.7, 0x6d4634)
      .rotateY(Math.PI / 2)
      .translate(11, 2.6, 0),
    arch(1.4, 2.3, PAINT.darkWood, true)
      .rotateY(Math.PI / 2)
      .translate(11.92, 0, 0),
    ...at(tower, 7.3, 0, 0),
  ]);
}

/** Grand hotel of about 1900: a long white block with a flat dark roof, balconies and a glazed ground-floor veranda. */
function grandHotel(): THREE.Object3D {
  const white = 0xe6e4dc;
  const trim = 0xf0eee8;
  const roofC = 0x35322f;
  const glass = 0x39434a;
  const bays = [-20.4, -17.6, -14.8, -11.2, -8, -4.8, -1, 2, 6.4, 10, 14.6, 18.6];
  const rows = [8.1, 11.2, 14.3, 17];
  const veranda: Flat = [
    [-21.3, 7.5],
    [-21.3, 12.1],
    [-4.5, 12.1],
    [-2, 14.6],
    [4.8, 14.6],
    [7, 12.1],
    [21.3, 12.1],
    [21.3, 7.5],
  ];
  const big = (o: number): Flat =>
    veranda.map(([x, z]) => [x + Math.sign(x) * (Math.abs(x) > 20 ? o : 0), z > 8 ? z + o : z]);
  const window = (w: number, h: number): Geo[] => [
    box(w + 0.3, h + 0.25, 0.1, trim).translate(0, -0.12, 0.05),
    box(w, h, 0.1, glass).translate(0, 0, 0.11),
    box(0.08, h, 0.06, trim).translate(0, 0, 0.17),
  ];
  const rail = (w: number): Geo[] => [
    box(w, 0.18, 1.1, trim).translate(0, -0.2, 0.55),
    box(w, 0.09, 0.09, trim).translate(0, 0.9, 1.02),
    box(w, 0.07, 0.06, trim).translate(0, 0.1, 1.02),
    ...repeat(Math.round(w / 0.55), (i) =>
      box(0.1, 0.9, 0.06, trim).translate(-w / 2 + 0.25 + i * 0.55, 0, 1.02),
    ),
  ];
  const front = (x: number) => (x > 3.7 ? 8.55 : 8.05);
  const end = (): Geo[] => [
    ...rows.flatMap((y) => [-4.8, 0, 4.8].flatMap((x) => at(window(1.1, 1.75), x, y, 22.2))),
    ...at(rail(16.1), 0, 16.55, 22.2),
  ];
  // the glazed front of the veranda: [x, z, turn, width of the window]
  const panes: readonly (readonly [number, number, number, number])[] = [
    ...[-19.6, -17.4, -15.2, -12.2, -9.4, -6.6].map((x) => [x, 12.1, 0, x < -14 ? 1.1 : 2] as const),
    [-3.25, 13.35, -Math.PI / 4, 2.2],
    [-0.6, 14.6, 0, 1.6],
    [3.4, 14.6, 0, 1.6],
    [5.9, 13.35, 0.85, 2.2],
    ...[9, 12.2, 15.4, 18.6].map((x) => [x, 12.1, 0, 2.2] as const),
  ];
  const posts: Flat = [
    [-21.3, 12.1],
    [-17.1, 12.1],
    [-12.9, 12.1],
    [-8.7, 12.1],
    [-4.5, 12.1],
    [-2, 14.6],
    [1.4, 14.6],
    [4.8, 14.6],
    [7, 12.1],
    [11.8, 12.1],
    [16.5, 12.1],
    [21.3, 12.1],
  ];
  return model([
    box(44.4, 26.4, 16.1, white).translate(0, -7, 0),
    box(18.5, 26.4, 1, white).translate(12.95, -7, 8),
    box(45.4, 0.35, 17.2, trim).translate(0, 19.35, 0),
    box(19.3, 0.35, 1.6, trim).translate(12.95, 19.33, 8.35),
    box(45, 0.3, 16.8, roofC).translate(0, 19.7, 0),
    // lake front
    ...rows.flatMap((y) => bays.flatMap((x) => at(window(1.15, 1.8), x, y, front(x)))),
    ...at(rail(25.9), -9.25, 16.55, 8.05),
    ...at(rail(18.5), 12.95, 16.55, 8.5),
    ...[-16.2, -3, 8.2].flatMap((x) => at(rail(4.6), x, 10.85, front(x) - 0.05)),
    ...[-11.2, 0.5, 16.6].flatMap((x) => at(rail(4.6), x, 13.95, front(x) - 0.05)),
    ...end().map((g) => g.rotateY(Math.PI / 2)),
    ...end().map((g) => g.rotateY(-Math.PI / 2)),
    ...rows.flatMap((y) => repeat(12, (i) => box(1.1, 1.8, 0.1, glass).translate(-20 + i * 3.64, y, -8.08))),
    // veranda with its balustrade
    prism(veranda, -7, 6.6, white),
    prism(big(0.25), 2.3, 2.6, 0x77797a),
    prism(big(0.35), 6.45, 6.8, 0x5b5d5f),
    prism(big(0.1), 6.8, 6.95, 0x8b857b),
    ...panes.flatMap(([x, z, turn, w]) => [
      ...at(
        [...window(w, 2.5), box(w, 0.07, 0.06, trim).translate(0, 1.75, 0.17)].map((g) => g.rotateY(turn)),
        x,
        3.1,
        z,
      ),
      ...at(
        [
          box(w * 0.7, 1.1, 0.1, glass)
            .translate(0, 0, 0.06)
            .rotateY(turn),
        ],
        x,
        0.3,
        z,
      ),
    ]),
    ...posts.map(([x, z]) => box(0.45, 1.3, 0.45, trim).translate(x, 6.8, z)),
    ...posts.slice(1).flatMap(([x, z], i) => {
      const [a, b] = posts[i]!;
      const l = Math.hypot(x - a, z - b);
      const turn = -Math.atan2(z - b, x - a);
      return [7.05, 7.75].map((y) =>
        box(l, 0.16, 0.14, trim)
          .rotateY(turn)
          .translate((x + a) / 2, y, (z + b) / 2),
      );
    }),
    // entrance: a little porch between two flights of stairs
    box(3.2, 9.6, 2.6, white).translate(1.4, -7, 15.9),
    hull(
      [
        [-0.6, 2.6, 17.6],
        [3.4, 2.6, 17.6],
        [-0.6, 2.6, 14.6],
        [3.4, 2.6, 14.6],
        [0.4, 3.5, 14.6],
        [2.4, 3.5, 14.6],
      ],
      0x8a4b36,
    ),
    arch(1.5, 2.5, DARK).translate(1.4, -1, 17.3),
    ...[-1, 1].flatMap((s) =>
      repeat(6, (i) => box(1.1, 6 - i * 0.45, 2.2, PALE).translate(1.4 + s * (2.1 + i * 1.05), -7 + 2, 16)),
    ),
    // on the roof: lift house and groups of clay chimney pots
    box(5.2, 2.4, 4.4, 0x46433f).translate(3.4, 19.9, -4.6),
    box(3, 4.4, 3, 0x8f8d86).translate(3.8, 19.9, -4.8),
    box(3.5, 0.3, 3.5, 0xb5b3aa).translate(3.8, 24.3, -4.8),
    ...(
      [
        [-20, 3],
        [-20.5, -4.5],
        [-12.5, 3.4],
        [-8, 2.6],
        [-11, -4.6],
        [0.4, 4.2],
        [9, 4.4],
        [14.5, -4],
        [19.5, 4.5],
      ] as const
    ).flatMap(([x, z]) => [
      box(1.9, 0.9, 0.8, 0x77706a).translate(x, 19.9, z),
      ...repeat(3, (i) => column(0.2, 0.17, 0.7, 0x9a5a42, 6).translate(x - 0.6 + i * 0.6, 20.8, z)),
    ]),
  ]);
}

/** Keep-like bell tower of the former abbey (about 1330) with its buttresses, and the temple beside it. +x is north. */
function tourDeLAbbaye(): THREE.Object3D {
  const stone = 0xa8a499;
  const cap = 0xbab6aa;
  const plaster = 0xc4b898;
  const tiles = 0x5f5149;
  const slate = 0x5a5b5a;
  const buttress = (side: Flat, w: number, turn: number): Geo =>
    slab(side, w, stone)
      .translate(0, 0, w / 2)
      .rotateY(turn);
  const high: Flat = [
    [3, -3],
    [6.9, -3],
    [6.75, 2.6],
    [6.35, 3.2],
    [6.35, 5.8],
    [5.75, 6.7],
    [5.75, 9.8],
    [4.9, 10.9],
    [3, 10.9],
  ];
  const low: Flat = [
    [3, -3],
    [6.4, -3],
    [6.3, 2.8],
    [5.95, 3.2],
    [5.95, 6.1],
    [4.8, 7.4],
    [3, 7.4],
  ];
  const raking: Flat = [
    [3, -3],
    [6.6, -3],
    [5.9, 0],
    [3.5, 9.6],
    [3, 9.6],
  ];
  const q = Math.PI / 4;
  const tower: Geo[] = [
    box(7.5, 9, 7.5, stone).translate(0, -3, 0),
    faceted(
      [
        [3.75, 0],
        [3.5, 0.35],
      ],
      4,
      cap,
    ).translate(0, 6, 0),
    box(7, 9.5, 7, stone).translate(0, 6, 0),
    buttress(high, 1.15, q),
    buttress(high, 1.15, -q),
    buttress(low, 1.25, 3 * q),
    buttress(low, 1.25, -3 * q),
    buttress(raking, 2, Math.PI).translate(0, 0, -2.5),
    buttress(raking, 1.3, Math.PI).translate(0, 0, 2.5),
    ...sides([0, 1, 2, 3], (k) => [
      ...stones(34, 6.9, 6.6, 15, 3.49, 31 + k * 7),
      ...stones(18, 5.4, 0, 5.6, 3.74, 91 + k * 7),
      // twin bell openings
      box(2.9, 0.22, 0.3, cap).translate(0, 12.15, 3.5),
      ...[-0.66, 0.66].flatMap((x) => [
        arch(1.3, 2.1, 0xb39a76, false, 0.2).translate(x, 12.35, 3.62),
        arch(0.95, 1.85, DARK, false, 0.2).translate(x, 12.37, 3.67),
        ...repeat(3, (i) => box(0.85, 0.1, 0.1, 0x7d4c30).translate(x, 12.9 + i * 0.35, 3.68)),
      ]),
      column(0.11, 0.11, 1.25, cap, 8).translate(0, 12.35, 3.68),
    ]),
    // clocks of iron numerals on the two sides with room for them, close to the southern corner
    ...at(clock(1.05, 0x1f2224), -2.3, 13.2, 3.57),
    ...at(
      clock(1.05, 0x1f2224).map((g) => g.rotateY(Math.PI)),
      -2.3,
      13.2,
      -3.57,
    ),
    // slits to the north
    ...[
      [7, 3.5],
      [2.2, 3.75],
    ].flatMap(([y, x]) => [
      box(0.14, 2.1, 0.95, cap).translate(x!, y! - 0.2, 0),
      box(0.14, 1.7, 0.4, DARK).translate(x! + 0.05, y!, 0),
    ]),
    box(7.5, 0.22, 7.5, 0x4a3527).translate(0, 15.35, 0),
    faceted(
      [
        [3.9, 0],
        [3.25, 0.95],
        [2.3, 2.5],
        [0.34, 6.1],
      ],
      4,
      slate,
    ).translate(0, 15.57, 0),
    ...repeat(4, (i) => {
      const [sx, sz] = [i % 2 ? 1 : -1, i < 2 ? 1 : -1];
      const hip = [
        [3.9, 15.6],
        [3.25, 16.55],
        [2.3, 18.1],
        [0.34, 21.7],
      ] as const;
      return hip
        .slice(1)
        .map(([r, y], k) =>
          bar([sx * hip[k]![0], hip[k]![1], sz * hip[k]![0]], [sx * r, y, sz * r], 0.07, 0x86583c, 4),
        );
    }),
    column(0.4, 0.09, 1.9, 0xa9785a, 8).translate(0, 21.5, 0),
    turned(
      [
        [0, 0],
        [0.2, 0.08],
        [0.28, 0.28],
        [0.2, 0.48],
        [0, 0.56],
      ],
      0x59452f,
      10,
    ).translate(0, 23.3, 0),
    ...at(cock(1.6, PAINT.gold), 0, 23.8, 0),
    box(1.5, 1, 0.8, 0x3c3029).translate(2.6, 16.3, 1),
    gable(1.1, 0.35, 1.8, slate).translate(2.9, 17.3, 1),
  ];
  const eaves: Flat = [
    [1.7, -7],
    [1.7, 10.1],
    [-19.3, 10.1],
    [-19.3, -7],
  ];
  const plan: Flat = [
    [1.2, -6.5],
    [1.2, 9.6],
    [-18.8, 9.6],
    [-18.8, -6.5],
  ];
  const win = () => framed(1.15, 2.3, 0x3a4650, 0xddd9cc);
  const temple: Geo[] = [
    prism(plan, -3, 4.7, plaster),
    prism(eaves, 4.55, 4.75, 0x574a40),
    roof(eaves, 4.75, [-19.3, -3.8, 1.55], 10.9, tiles),
    slab(
      [
        [-8, 4.6],
        [8, 4.6],
        [0, 10.4],
      ],
      0.2,
      plaster,
    )
      .rotateY(-Math.PI / 2)
      .translate(-19.42, 0, 1.55),
    ...repeat(5, (i) => at(win(), -16.4 + i * 3.7, 1.2, 9.6)),
    ...repeat(5, (i) =>
      at(
        win().map((g) => g.rotateY(Math.PI)),
        -16.4 + i * 3.7,
        1.2,
        -6.5,
      ),
    ),
    // gable with the oculus towards the tower
    slab(
      [
        [-3.5, -3],
        [3.5, -3],
        [3.5, 5.6],
        [0, 8.6],
        [-3.5, 5.6],
      ],
      1.2,
      plaster,
    )
      .rotateY(Math.PI / 2)
      .translate(1.75, 0, 2.3),
    hull(
      [
        [2.1, 5.4, -1.6],
        [2.1, 8.95, 2.3],
        [2.1, 5.4, 6.2],
        [-4, 8.95, 2.3],
        [-1.3, 5.9, -1.3],
        [-1.3, 5.9, 5.9],
        [2.1, 5.65, -1.6],
        [2.1, 5.65, 6.2],
      ],
      tiles,
    ).translate(-0.45, 0.12, 0),
    ...[0.95, 0.68].map((r, i) =>
      paint(
        new THREE.CylinderGeometry(r, r, 0.14, 14).rotateZ(Math.PI / 2),
        i ? 0x3a4650 : 0xddd9cc,
      ).translate(1.8 + i * 0.06, 6.5, 2.3),
    ),
    ...[0.3, 4.3].flatMap((z) =>
      at(
        win().map((g) => g.rotateY(Math.PI / 2)),
        1.75,
        1.3,
        z,
      ),
    ),
    // sacristy
    box(3.3, 6, 5, plaster).translate(3.1, -3, -3),
    roof(
      [
        [1.2, -5.9],
        [5.1, -5.9],
        [5.1, -0.1],
        [1.2, -0.1],
      ],
      3,
      [1.2, 3.2, -3],
      5.4,
      tiles,
    ),
  ];
  // arcade of the old cloister, set up again in the churchyard wall
  const arcade: Geo[] = [
    slab(
      [
        [-2.3, -2],
        [-1.6, -2],
        [-1.6, 1.9],
        [-1.1, 3],
        [0, 3.75],
        [1.1, 3],
        [1.6, 1.9],
        [1.6, -2],
        [2.3, -2],
        [2.3, 2.6],
        [1.7, 4.2],
        [-1.7, 4.2],
        [-2.3, 2.6],
      ],
      0.6,
      cap,
    ),
    bar([-1.6, 2, -0.3], [1.6, 2, -0.3], 0.1, cap),
    bar([0, -1, -0.3], [0, 2.4, -0.3], 0.13, cap, 8),
    ...[-0.8, 0.8].map((x) => bar([x, 2, -0.3], [x * 0.4, 3.4, -0.3], 0.1, cap)),
  ];
  return model([
    ...at(tower, 10.7, -0.3, 0.15),
    ...temple,
    ...at(
      arcade.map((g) => g.rotateY(Math.PI / 2)),
      6.6,
      0,
      -9,
    ),
  ]);
}

/** Small shingled church on the hill with a sweeping copper roof and a ridge turret. +x is the entrance side. */
function templeDesBioux(): THREE.Object3D {
  const shingle = 0x98918a;
  const roofC = 0x58625a;
  const seam = 0x768a7f;
  const eaves: Flat = [
    [8.2, 5.25],
    [8.2, -5.25],
    [-8.2, -5.25],
    [-8.2, 5.25],
  ];
  const knee: Flat = [
    [7.1, 3.85],
    [7.1, -3.85],
    [-7.25, -3.85],
    [-7.25, 3.85],
  ];
  const [xa, xb] = [-5, 4.9];
  const sweep = hull(
    [...eaves.map(([x, z]): P3 => [x, 3.15, z]), ...knee.map(([x, z]): P3 => [x, 4.35, z])],
    roofC,
  );
  const turret: Geo[] = [
    box(3.1, 5.4, 3.1, 0x626b62).translate(0, 6, 0),
    ...repeat(4, (i) => box(0.16, 5.4, 0.16, seam).translate(i % 2 ? 1.53 : -1.53, 6, i < 2 ? 1.53 : -1.53)),
    ...sides([0, 1, 2, 3], () => [
      box(1, 2, 0.12, 0x3a3128).translate(0, 8.7, 1.56),
      ...repeat(5, (i) => box(0.86, 0.14, 0.16, 0xa9a294).translate(0, 8.85 + i * 0.37, 1.58)),
      ...[-1, 1].map((x) => box(0.07, 5, 0.07, seam).translate(x * 0.95, 6.2, 1.56)),
    ]),
    faceted(
      [
        [1.6, 0],
        [2.6, 0.3],
        [2.6, 0.45],
      ],
      8,
      0x4b3a2c,
    ).translate(0, 11, 0),
    faceted(
      [
        [2.68, 0],
        [1.75, 0.65],
        [1.25, 1.5],
        [0.95, 2.7],
        [0.1, 7.3],
      ],
      8,
      0x7f968a,
    ).translate(0, 11.42, 0),
    turned(
      [
        [0, 0],
        [0.22, 0.2],
        [0, 0.42],
      ],
      0x7f968a,
      8,
    ).translate(0, 18.6, 0),
    ...at(cock(1, DARK), 0, 18.7, 0),
  ];
  return model([
    box(15.2, 3.6, 9.5, 0xd8d5cb).translate(-0.1, -3, 0),
    box(13.1, 2.7, 9.3, shingle).translate(-1.1, 0.55, 0),
    ...repeat(8, (i) => box(13.16, 0.05, 9.38, 0x7c756e).translate(-1.1, 0.75 + i * 0.28, 0)),
    box(13.2, 0.28, 9.42, 0x8a5a41).translate(-1.1, 2.95, 0),
    box(16.5, 0.16, 10.6, 0x4b3a2c).translate(0, 3.06, 0),
    // sheltered entrance at the gable end
    box(1.9, 2.5, 0.3, 0xd8d5cb).translate(6.5, 0.6, 4.5),
    box(1.9, 2.5, 0.3, 0xd8d5cb).translate(6.5, 0.6, -4.5),
    box(0.16, 2.3, 1.9, 0x6e3d2a).translate(5.5, 0.6, 0),
    ...[-2.9, 2.9].map((z) => box(0.14, 1.1, 1.5, PAINT.glass).translate(5.5, 1.5, z)),
    ...[-4.4, -1.5, 1.5, 4.4].map((z) => box(0.24, 2.5, 0.24, 0x6b4a35).translate(7.35, 0.6, z)),
    sweep.translate(0, 0.05, 0),
    roof(knee, 4.38, [xa, xb, 0], 8.5, roofC),
    bar([xa, 8.52, 0], [xb, 8.52, 0], 0.1, seam),
    ...[1, -1].flatMap((s) => [
      ...repeat(15, (i) => {
        const k = i / 14;
        const x = -6.9 + k * 13.7;
        const top = xa + k * (xb - xa);
        return [
          bar([x * 1.14, 3.24, s * 5.25], [x, 4.42, s * 3.85], 0.05, seam, 3),
          bar([x, 4.42, s * 3.85], [top, 8.5, 0], 0.05, seam, 3),
        ];
      }),
      ...repeat(7, (i) => {
        const z = -3.6 + i * 1.2;
        const x = s > 0 ? 7.1 : -7.25;
        return [
          bar([s * 8.2, 3.24, z * 1.36], [x, 4.42, z], 0.05, seam, 3),
          bar([x, 4.42, z], [s > 0 ? xb : xa, 8.48, 0], 0.05, seam, 3),
        ];
      }),
    ]),
    box(0.75, 1.5, 0.75, 0x6b5b4e).translate(-5, 7.9, 0),
    box(0.95, 0.15, 0.95, 0x9a5138).translate(-5, 9.5, 0),
    ...at(turret, 3.1, 0, 0),
  ]);
}

export const LANDMARKS: RouteLandmark[] = [
  {
    name: 'Temple du Lieu',
    e: 2511452,
    n: 1166900,
    facing: 320,
    replaceM: 8,
    clearM: 9,
    build: templeDuLieu,
  },
  { name: 'Cheval ailé', e: 2514802.5, n: 1168932, facing: 25, clearM: 8, build: chevalAile },
  {
    name: 'Temple du Pont',
    e: 2515274,
    n: 1168758,
    facing: 290.5,
    replaceM: 14,
    clearM: 30,
    build: templeDuPont,
  },
  {
    name: 'Grand Hôtel du Lac de Joux',
    e: 2515360.4,
    n: 1168610.8,
    facing: 230.1,
    replaceM: 14,
    clearM: 42,
    build: grandHotel,
  },
  {
    name: "Tour de l'Abbaye",
    e: 2514336,
    n: 1167140,
    facing: 85,
    replaceM: 28,
    clearM: 50,
    build: tourDeLAbbaye,
  },
  {
    name: 'Temple des Bioux',
    e: 2510819,
    n: 1164099,
    facing: 240.3,
    replaceM: 6,
    clearM: 42,
    build: templeDesBioux,
  },
];
