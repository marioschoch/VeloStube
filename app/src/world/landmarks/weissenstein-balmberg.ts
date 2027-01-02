/** Solothurn, Oberdorf, the Weissenstein and Welschenrohr. Positions and outlines: swisstopo maps and aerial photos. */
import * as THREE from 'three';
import { bar, box, column, gable, hip, model, PAINT, paint, repeat, slab, turned } from './kit';
import type { RouteLandmark } from './types';

type Geo = THREE.BufferGeometry;
type Colour = THREE.ColorRepresentation;
type P2 = readonly [number, number];
type P3 = readonly [number, number, number];

const ROOF = 0x5a443a;
const STONE = 0xc4c0b2;
const STONE_DARK = 0xa5a193;
const WALL = 0xd0cdc3;
const GREY = 0x9b9a92;
const SHINGLE = 0x6c7178;
const LOUVRE = 0x3a4540;

/** Turns about the vertical: wall parts are built facing +z. */
const FRONT = 0;
const RIGHT = Math.PI / 2;
const BACK = Math.PI;
const LEFT = -Math.PI / 2;

/** Turns and moves parts. */
const at = (g: Geo | Geo[], x: number, y: number, z: number, turn = 0): Geo[] =>
  [g].flat().map((p) => p.rotateY(turn).translate(x, y, z));

/** Square or polygonal body with flat faces from [half width, height] pairs, faces towards the axes. */
function facets(profile: readonly P2[], colour: Colour, sides = 4): Geo {
  const k = 1 / Math.cos(Math.PI / sides);
  const g = turned(
    profile.map(([r, y]) => [r * k, y] as const),
    colour,
    sides,
  ).rotateY(Math.PI / sides);
  g.computeVertexNormals();
  return g;
}

/** Flat triangles from a point to every edge of a line: hipped ends of roofs. */
function fan(tip: P3, line: readonly P3[], colour: Colour): Geo {
  const v = line.slice(1).flatMap((p, i) => [...line[i]!, ...p, ...tip]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  return paint(g, colour);
}

/** Box between two heights, given by its edges. */
const block = (x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, colour: Colour): Geo =>
  box(x1 - x0, y1 - y0, z1 - z0, colour).translate((x0 + x1) / 2, y0, (z0 + z1) / 2);

/** Walls over any outline (x/z), from y0 to y1. */
const walls = (outline: readonly P2[], y0: number, y1: number, colour: Colour): Geo =>
  slab(
    outline.map(([x, z]) => [x, -z] as const),
    y1 - y0,
    colour,
  )
    .rotateX(-Math.PI / 2)
    .translate(0, y1, 0);

/** Gable roof with the ridge along z. */
const gableZ = (w: number, rise: number, d: number, colour: Colour): Geo =>
  gable(d, rise, w, colour).rotateY(Math.PI / 2);

/** Outline of an opening with a round (or pointed) head; x centred, sill at y = 0. */
function archLine(w: number, h: number, pointed = false, n = 8): P2[] {
  const r = w / 2;
  const line: P2[] = [
    [-r, 0],
    [r, 0],
  ];
  const head = pointed ? r * 1.6 : r;
  for (let i = 0; i <= n; i++) {
    const a = (Math.PI * i) / n;
    const x = r * Math.cos(a);
    line.push([x, h - head + (pointed ? head * (1 - (x / r) ** 2) ** 0.75 : r * Math.sin(a))]);
  }
  return line;
}

/** Window with a round head in front of a wall. */
const arch = (w: number, h: number, colour: Colour = PAINT.glass, frame?: Colour, pointed = false): Geo[] => [
  slab(archLine(w, h, pointed), 0.3, colour).translate(0, 0, 0.22),
  ...(frame === undefined
    ? []
    : [slab(archLine(w + 0.5, h + 0.45, pointed), 0.2, frame).translate(0, -0.2, 0.1)]),
];

/** Half-round window. */
const lunette = (w: number, colour: Colour = PAINT.glass): Geo =>
  slab(
    Array.from({ length: 11 }, (_, i) => {
      const a = (Math.PI * i) / 10;
      return [(w / 2) * Math.cos(a), (w / 2) * Math.sin(a)] as const;
    }),
    0.1,
    colour,
  ).translate(0, 0, 0.2);

/** Round disc facing +z. */
const disc = (r: number, colour: Colour, z: number, sides = 24): Geo =>
  column(r, r, 0.06, colour, sides)
    .rotateX(Math.PI / 2)
    .translate(0, 0, z);

/** Rectangular window with shutters. */
const win = (w: number, h: number, shutter?: Colour): Geo[] => [
  box(w, h, 0.3, PAINT.glass).translate(0, 0, 0),
  box(0.08, h, 0.04, WALL).translate(0, 0, 0.19),
  ...(shutter === undefined
    ? []
    : [-1, 1].map((s) => box(w * 0.5, h + 0.1, 0.3, shutter).translate(s * w * 0.78, -0.05, 0.05))),
];

/** Dial with hour marks and hands. */
function clock(d: number, face: Colour, ring: Colour, mark: Colour): Geo[] {
  const r = d / 2;
  return [
    disc(r, mark, 0.04),
    disc(r * 0.95, ring, 0.14),
    disc(r * 0.6, face, 0.24),
    ...repeat(12, (i) =>
      box(r * 0.09, r * 0.27, 0.05, mark)
        .translate(0, r * 0.65, 0.22)
        .rotateZ((-i * Math.PI) / 6),
    ),
    box(r * 0.09, r * 0.8, 0.05, mark)
      .translate(0, -r * 0.12, 0.34)
      .rotateZ(-1.05),
    box(r * 0.12, r * 0.52, 0.05, mark)
      .translate(0, -r * 0.1, 0.42)
      .rotateZ(0.96),
  ];
}

/** Golden ball and weather vane on a tip. */
const vane = (y: number, h: number, ball: number): Geo[] => [
  bar([0, y, 0], [0, y + h, 0], 0.07, PAINT.slate),
  paint(new THREE.SphereGeometry(ball, 10, 8).translate(0, y + ball, 0), PAINT.gold),
  box(0.9, 0.45, 0.06, PAINT.slate).translate(0.45, y + h * 0.75, 0),
];

/** Golden ball and cross on a tip. */
const cross = (y: number, h: number, ball: number): Geo[] => [
  bar([0, y, 0], [0, y + h, 0], 0.07, PAINT.slate),
  paint(new THREE.SphereGeometry(ball, 10, 8).translate(0, y + ball, 0), PAINT.gold),
  bar([0, y + h * 0.7, -h * 0.2], [0, y + h * 0.7, h * 0.2], 0.07, PAINT.slate),
  bar([-h * 0.2, y + h * 0.7, 0], [h * 0.2, y + h * 0.7, 0], 0.07, PAINT.slate),
];

/** Deterministic value 0–1 for the shade of a stone. */
const grain = (i: number): number => {
  const s = Math.sin(i * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};

/* ---------------------------------------------------------------- Solothurn */

function bieltor(): THREE.Object3D {
  const [w, d, eaves] = [9.7, 9.3, 25.2];
  const gate = archLine(3.9, 5.2, false, 10).map(([x, y]) => [x, y < 0.01 ? -2.9 : y] as const);
  const shell = (h: number): P2[] => [
    [-w / 2, -3],
    [w / 2, -3],
    [w / 2, h],
    [-w / 2, h],
  ];
  const faces: [number, number][] = [
    [FRONT, d / 2],
    [RIGHT, w / 2],
    [BACK, d / 2],
    [LEFT, w / 2],
  ];
  return model([
    slab(shell(9), d, GREY, [gate]).translate(0, 0, d / 2),
    box(w, eaves - 9, d, GREY).translate(0, 9, 0),
    slab(gate, 0.2, 0x35322e, [
      archLine(3.2, 4.7, false, 10).map(([x, y]) => [x, y < 0.01 ? -2.8 : y] as const),
    ]),
    // lower part of large blocks on the field side
    slab(
      [
        [-w / 2 - 0.15, -3],
        [w / 2 + 0.15, -3],
        [w / 2 + 0.15, 8.6],
        [-w / 2 - 0.15, 8.6],
      ],
      0.3,
      0xaaa79d,
      [gate],
    ).translate(0, 0, d / 2 + 0.2),
    ...repeat(9, (i) =>
      [-1, 1].map((s) =>
        box(i % 2 ? 1.5 : 2.1, 0.07, 0.06, 0x77766f).translate(s * (i % 2 ? 3.4 : 3.1), 0.6 + i * 0.95, 4.86),
      ),
    ),
    // joints of the ashlar above
    ...repeat(12, (i) => box(w + 0.08, 0.06, d + 0.08, 0x86857d).translate(0, 9.6 + i * 1.28, 0)),
    // town side: yellowish plaster
    slab(shell(eaves), 0.12, 0xcfc39c, [gate]).translate(0, 0, -d / 2 - 0.02),
    // statue on its console and the golden plaque
    box(1.3, 0.3, 0.8, STONE).translate(0, 9.3, 5),
    column(0.4, 0.28, 1.7, 0x6b6a5e, 8).translate(0, 9.6, 5.05),
    paint(new THREE.SphereGeometry(0.26, 8, 6).translate(0, 11.5, 5.05), 0xc9a68a),
    bar([0.45, 9.8, 5.2], [0.45, 12.4, 5.2], 0.05, PAINT.gold),
    box(1.5, 1.5, 0.12, PAINT.gold).translate(0, 7.2, 4.92),
    box(1.15, 1.15, 0.1, 0x8d2a20).translate(0, 7.37, 4.98),
    ...faces.flatMap(([turn, r]) => [
      ...clock(4.3, 0xa23a22, 0x1e1d1b, PAINT.gold).flatMap((g) =>
        at(g.translate(0, 20.9, r + 0.1), 0, 0, 0, turn),
      ),
      ...[-1, 1].flatMap((s) =>
        at(box(0.95, 1.1, 0.12, PAINT.glass).translate(s * 2.2, 23.5, r + 0.05), 0, 0, 0, turn),
      ),
      ...at(box(0.3, 1.5, 0.12, PAINT.glass).translate(0, 15.2, r + 0.05), 0, 0, 0, turn),
    ]),
    // roof with a flat flare, copper lantern and spire
    box(w + 1.9, 0.35, d + 1.9, 0x4a2f22).translate(0, eaves - 0.1, 0),
    facets(
      [
        [6, 0],
        [4.2, 1.1],
        [1.5, 3.9],
      ],
      ROOF,
    ).translate(0, eaves + 0.25, 0),
    box(2.9, 0.9, 2.9, PAINT.copper).translate(0, eaves + 3.4, 0),
    box(2.3, 2.3, 2.3, 0x39463f).translate(0, eaves + 4.3, 0),
    ...[-1, 1].flatMap((a) =>
      [-1, 1].map((b) => box(0.35, 2.3, 0.35, 0x5d8a78).translate(a * 1.15, eaves + 4.3, b * 1.15)),
    ),
    facets(
      [
        [1.75, 0],
        [1.7, 0.15],
        [1.0, 1.1],
        [0.5, 2.6],
        [0.1, 4.8],
      ],
      PAINT.copper,
    ).translate(0, eaves + 6.6, 0),
    ...vane(eaves + 11.2, 2, 0.28),
  ]);
}

/** Bossed block of the round towers: five faces standing out of the wall. */
function boss(i: number): Geo {
  const [w, h, e] = [0.86, 0.43, 0.16];
  const A: P3[] = [
    [-w, -h, 0],
    [w, -h, 0],
    [w, h, 0],
    [-w, h, 0],
  ];
  const B = A.map(([x, y]) => [x * (1 - e), y * (1 - e * 2), 0.34] as const);
  const v: number[] = [...B[0]!, ...B[1]!, ...B[2]!, ...B[0]!, ...B[2]!, ...B[3]!];
  for (let k = 0; k < 4; k++) {
    const m = (k + 1) % 4;
    v.push(...A[k]!, ...A[m]!, ...B[m]!, ...A[k]!, ...B[m]!, ...B[k]!);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  return paint(g, new THREE.Color(0xa09e95).multiplyScalar(0.72 + 0.42 * grain(i)));
}

function buristurm(): THREE.Object3D {
  const [rows, per, r] = [16, 34, 9.9];
  const ports = [-1.9, -0.65, 0.65, 1.9, 3.14];
  return model([
    column(r, r, 18, 0x66655f, 40).translate(0, -3, 0),
    ...repeat(rows, (j) =>
      repeat(per, (i) => {
        const a = ((i + (j % 2) / 2) * 2 * Math.PI) / per;
        return boss(j * 97 + i)
          .translate(0, 0.1 + j * 0.92, r - 0.05)
          .rotateY(a);
      }),
    ),
    // smooth rounded parapet
    turned(
      [
        [10.35, 14.3],
        [10.5, 14.45],
        [10.5, 14.85],
        [10.3, 15],
        [10.1, 16.2],
        [9.5, 17.7],
        [8.6, 18.9],
        [7, 18.95],
      ],
      0xaeaba0,
      40,
    ),
    ...[15.7, 16.9].map((y) =>
      turned(
        [
          [y < 16 ? 10.22 : 9.86, y],
          [y < 16 ? 10.2 : 9.83, y + 0.08],
        ],
        0x77756d,
        40,
      ),
    ),
    ...ports.flatMap((a) => [
      ...at(box(1.5, 1.5, 1.5, 0x1f1e1c).translate(0, 16.3, 9), 0, 0, 0, a),
      ...at(box(2.3, 0.95, 0.5, 0x171615).translate(0, 8.4, r + 0.2), 0, 0, 0, a + 0.62),
      ...at(box(2.9, 0.3, 0.5, 0x8f8d84).translate(0, 9.35, r + 0.24), 0, 0, 0, a + 0.62),
    ]),
    turned(
      [
        [9.3, 18.5],
        [7.4, 19.7],
        [4, 22.4],
        [0.15, 25.6],
      ],
      0x54413a,
      32,
    ),
    ...vane(25.5, 2.4, 0.28),
  ]);
}

/** Statue on the parapets. */
const statue = (x: number, y: number, z: number): Geo[] => [
  box(0.9, 0.5, 0.8, STONE).translate(x, y, z),
  column(0.48, 0.3, 1.9, STONE_DARK, 7).translate(x, y + 0.5, z),
  paint(new THREE.SphereGeometry(0.24, 7, 5).translate(x, y + 2.6, z), STONE_DARK),
];

function stUrsen(): THREE.Object3D {
  const cornice = (x0: number, x1: number, z0: number, z1: number, y: number, out = 0.5) => [
    block(x0 - out, x1 + out, z0 - out, z1 + out, y, y + 0.5, STONE),
    block(x0 - out * 0.5, x1 + out * 0.5, z0 - out * 0.5, z1 + out * 0.5, y - 0.45, y, STONE_DARK),
  ];
  const conch = (turn: number, reach: number): Geo[] => [
    ...at(
      [
        column(8, 8, 24, WALL, 28).translate(0, -3, reach),
        box(16, 24, reach, WALL).translate(0, -3, reach / 2),
        turned(
          [
            [8.1, 20],
            [8.5, 20.3],
            [8.5, 20.9],
            [8.1, 21.1],
          ],
          STONE,
          28,
        ).translate(0, 0, reach),
        turned(
          [
            [8.15, 11],
            [8.35, 11.1],
            [8.35, 11.6],
            [8.15, 11.7],
          ],
          STONE_DARK,
          28,
        ).translate(0, 0, reach),
        turned(
          [
            [8.3, 21],
            [0.05, 26],
          ],
          ROOF,
          28,
        ).translate(0, 0, reach),
        gableZ(16.6, 5, reach, ROOF).translate(0, 21, reach / 2),
      ],
      0,
      0,
      0,
      turn,
    ),
    ...[-1, 0, 1].flatMap((k) =>
      [4, 13.5].flatMap((y) =>
        at(
          at([box(2.3, 3.6, 0.5, PAINT.glass), box(2.9, 4.2, 0.3, STONE).translate(0, -0.3, 0)], 0, y, 8, k),
          0,
          0,
          0,
        ).flatMap((g) => at(g.translate(0, 0, reach), 0, 0, 0, turn)),
      ),
    ),
    ...[-1.5, -0.5, 0.5, 1.5].flatMap((k) =>
      at(box(1, 20, 0.5, STONE).translate(0, 0, 8).rotateY(k).translate(0, 0, reach), 0, 0, 0, turn),
    ),
  ];
  const [tx, tz] = [-12.4, -17.5];
  const towerSides = [FRONT, RIGHT, BACK, LEFT];
  return model([
    // nave, aisles with flat roofs behind the parapet
    block(-8, 8, 0, 33, -3, 20.6, WALL),
    gableZ(16.6, 5.6, 26, ROOF).translate(0, 20.6, 20),
    block(-16, 16, 7, 33, -3, 18.6, WALL),
    ...[-1, 1].flatMap((s) => [
      block(s * 15.8 - 0.4, s * 15.8 + 0.4, 8, 33, 18.6, 19.9, STONE),
      block(s * 16 - 0.5, s * 16 + 0.5, 8, 33, 17.9, 18.5, STONE),
      block(s * 16 - 0.35, s * 16 + 0.35, 8, 33, -3, 2, STONE_DARK),
      ...repeat(4, (i) => block(s * 16 - 0.4, s * 16 + 0.4, 8.4 + i * 7.3, 9.9 + i * 7.3, 2, 18, STONE)),
      ...repeat(3, (i) => at(lunette(4.6), s * 16, 11.4, 12.9 + i * 7.3, s > 0 ? RIGHT : LEFT)),
    ]),
    // three round arms and the crossing
    ...conch(RIGHT, 14.2),
    ...conch(LEFT, 14.2),
    ...conch(BACK, 15.2),
    block(-8, 8, -8, 8, 18, 25.5, WALL),
    column(7.6, 7.6, 7, WALL, 32).translate(0, 24, 0),
    turned(
      [
        [7.7, 30.2],
        [8.3, 30.7],
        [8.3, 31.2],
        [7.7, 31.3],
      ],
      STONE,
      32,
    ),
    ...repeat(8, (i) => [
      ...at(
        arch(2.1, 3.6, PAINT.glass, STONE).map((g) => g.translate(0, 26, 7.55)),
        0,
        0,
        0,
        (i * Math.PI) / 4,
      ),
      ...at(box(0.9, 5, 0.4, STONE).translate(0, 25.4, 7.6), 0, 0, 0, ((i + 0.5) * Math.PI) / 4),
    ]),
    turned(
      [
        [7.9, 31.2],
        [7.5, 33],
        [6.3, 35],
        [4.4, 36.8],
        [2.2, 37.8],
        [1.5, 38],
      ],
      PAINT.copper,
      32,
    ),
    ...repeat(16, (i) =>
      at(
        [
          bar([0, 31.3, 7.95], [0, 33.1, 7.5], 0.09, 0x5d8f7c, 4),
          bar([0, 33.1, 7.5], [0, 35.05, 6.35], 0.09, 0x5d8f7c, 4),
          bar([0, 35.05, 6.35], [0, 36.85, 4.45], 0.09, 0x5d8f7c, 4),
          bar([0, 36.85, 4.45], [0, 37.85, 2.2], 0.09, 0x5d8f7c, 4),
        ],
        0,
        0,
        0,
        (i * Math.PI) / 8,
      ),
    ),
    column(1.5, 1.4, 4, STONE, 12).translate(0, 37.6, 0),
    ...repeat(6, (i) =>
      at(
        arch(0.7, 2.4, LOUVRE).map((g) => g.translate(0, 38.4, 1.4)),
        0,
        0,
        0,
        (i * Math.PI) / 3,
      ),
    ),
    turned(
      [
        [1.9, 41.5],
        [1.8, 41.8],
        [1.5, 42.8],
        [0.7, 43.6],
        [0.75, 44.3],
        [0.15, 45.6],
      ],
      PAINT.copper,
      16,
    ),
    ...cross(45.4, 2.6, 0.45),
    // sacristies beside the choir
    block(8, 16, -22, -13, -3, 20, WALL),
    block(7.6, 16.4, -22.4, -12.6, 20, 20.8, 0x6b9684),
    block(7, 15, -13, -7, -3, 18, WALL),
    block(-15, -7, -13, -7, -3, 18, WALL),
    // bell tower
    ...at(
      [
        box(9.8, 35, 9.8, WALL).translate(0, -3, 0),
        ...[-1, 1].flatMap((a) => [-1, 1].map((b) => box(2, 35, 2, STONE).translate(a * 4.1, -3, b * 4.1))),
        ...[11.3, 20.4, 31.2].flatMap((y) => cornice(-5.1, 5.1, -5.1, 5.1, y, y > 30 ? 0.9 : 0.5)),
        facets(
          [
            [4.05, 31.7],
            [4.05, 43.5],
          ],
          WALL,
          8,
        ),
        box(5.4, 11.8, 8.4, STONE).translate(0, 31.7, 0),
        box(8.4, 11.8, 5.4, STONE).translate(0, 31.7, 0),
        ...cornice(-4.2, 4.2, -4.2, 4.2, 43.3, 0.7),
        facets(
          [
            [3.7, 43.8],
            [3.7, 47.4],
            [4.3, 47.5],
            [4.3, 47.9],
          ],
          STONE,
          8,
        ),
        // open gallery
        ...repeat(8, (i) =>
          at(bar([-1.75, 48.9, 4.2], [1.75, 48.9, 4.2], 0.1, STONE), 0, 0, 0, (i * Math.PI) / 4),
        ),
        ...repeat(24, (i) => bar([0, 47.9, 4.3], [0, 48.9, 4.3], 0.09, STONE, 4).rotateY((i * Math.PI) / 12)),
        facets(
          [
            [3.5, 47.8],
            [3.6, 49],
            [3.3, 50.2],
            [2.9, 51.8],
            [2.5, 53.6],
            [1.7, 55.6],
            [0.8, 57],
            [0.55, 57.6],
            [0.7, 58.2],
            [0.2, 59.4],
          ],
          PAINT.copper,
          8,
        ),
        ...cross(59.2, 4.6, 0.6),
        ...towerSides.flatMap((t) =>
          at(
            [
              ...arch(3, 7.4, LOUVRE, WALL).map((g) => g.translate(0, 33.6, 4.2)),
              ...repeat(8, (i) => box(2.8, 0.12, 0.1, 0x5d6b63).translate(0, 34.2 + i * 0.7, 4.46)),
              ...[-1, 1].map((s) => column(0.45, 0.4, 10.6, STONE, 8).translate(s * 2.5, 31.7, 4.35)),
              box(2, 3, 0.3, PAINT.glass).translate(0, 14.3, 5.05),
              box(2.8, 3.8, 0.1, STONE).translate(0, 13.9, 4.92),
              box(4.6, 5, 0.12, STONE_DARK).translate(0, 23.5, 4.92),
              box(4, 4.4, 0.3, WALL).translate(0, 23.8, 5.0),
            ],
            0,
            0,
            0,
            t,
          ),
        ),
      ],
      tx,
      0,
      tz,
    ),
    // west front: two orders, balustrade and statues
    block(-17, 17, 32, 39, -3, 15.5, STONE),
    ...cornice(-17, 17, 32, 39, 15.5, 0.7),
    block(-17, 17, 32.5, 38.6, 16, 18.5, STONE),
    block(-10, 10, 33, 38.4, 18.5, 26.5, STONE),
    ...cornice(-10, 10, 33, 38.4, 26.5, 0.7),
    slab(
      [
        [-7, 27],
        [7, 27],
        [5.5, 28.6],
        [2.8, 30],
        [0, 30.5],
        [-2.8, 30],
        [-5.5, 28.6],
      ],
      1.6,
      STONE,
    ).translate(0, 0, 38.4),
    ...at(cross(30.3, 3.4, 0.5), 0, 0, 37.6),
    ...[-15.6, -11.4, -7.2, -3.6, 3.6, 7.2, 11.4, 15.6].map((x) =>
      column(0.75, 0.62, 14, WALL, 10).translate(x, 1, 39.2),
    ),
    ...[-8.8, -3.6, 3.6, 8.8].map((x) => column(0.6, 0.5, 9.5, WALL, 10).translate(x, 16.6, 38.6)),
    ...at(arch(3.4, 7.5, 0x2f3a33, WALL), 0, 1, 39),
    ...[-9.3, 9.3].flatMap((x) => [
      ...at(arch(2.2, 5, 0x2f3a33, WALL), x, 1, 39),
      box(2.6, 2, 0.15, STONE_DARK).translate(x, 9, 39.05),
    ]),
    ...at(arch(3.2, 6, PAINT.glass, WALL), 0, 18.8, 38.4),
    ...[-6.2, 6.2].map((x) => box(1.9, 4.2, 0.15, STONE_DARK).translate(x, 19.2, 38.42)),
    ...[-15.8, -13.4, -11].flatMap((x) => [...statue(x, 18.5, 38), ...statue(-x, 18.5, 38)]),
    ...[-9.3, -7.6].flatMap((x) => [...statue(x, 27, 37.8), ...statue(-x, 27, 37.8)]),
    // the great stairs
    ...repeat(8, (i) => block(-15, 15, 38, 53 - i * 1.5, -3, -0.9 + i * 0.25, i % 2 ? STONE : STONE_DARK)),
  ]);
}

/* ------------------------------------------------------------------ Oberdorf */

/** Small red ridge turret with an onion. */
const turret = (h: number): Geo[] => [
  facets(
    [
      [0.75, -2],
      [0.75, h],
    ],
    0x93332a,
    6,
  ),
  ...repeat(6, (i) =>
    at(
      arch(0.55, 1.1, 0x2a1512).map((g) => g.translate(0, h - 1.5, 0.7)),
      0,
      0,
      0,
      (i * Math.PI) / 3,
    ),
  ),
  turned(
    [
      [1.05, h],
      [0.8, h + 0.35],
      [1, h + 0.95],
      [0.75, h + 1.5],
      [0.2, h + 2],
      [0.06, h + 2.7],
    ],
    0x5c7f78,
    12,
  ),
  ...cross(h + 2.6, 1.5, 0.16),
];

function oberdorf(): THREE.Object3D {
  const [eaves, rise] = [8.6, 6.4];
  const chancel: P2[] = [
    [-14.8, 5.7],
    [-18.6, 2.5],
    [-18.6, -3],
    [-13.5, -6.1],
  ];
  const apse: P2[] = [
    [16.1, 11.8],
    [13.5, 15.3],
    [7.6, 15.3],
    [4.3, 11.8],
  ];
  const wide = (l: P2[], cx: number, cz: number) =>
    l.map(([x, z]) => [cx + (x - cx) * 1.06, eaves, cz + (z - cz) * 1.06] as const);
  const tall = (x: number, z: number, turn: number) => at(arch(1.5, 4.2, PAINT.glass, GREY), x, 2.6, z, turn);
  const [tx, tz] = [12.15, -10];
  return model([
    // nave with the gable to the north-west
    block(-8, 15.8, -7.9, 7.6, -3, eaves, WALL),
    slab(
      [
        [-7.7, 0],
        [7.7, 0],
        [0, rise],
      ],
      0.5,
      WALL,
    )
      .rotateY(RIGHT)
      .translate(15.8, eaves, 0),
    gable(28.2, rise, 16.6, ROOF).translate(1.3, eaves, 0),
    // choir
    walls([[-7, 5.9], ...chancel, [-7, -6.1]], -3, eaves, WALL),
    fan(
      [-12.8, eaves + rise, 0],
      [[-12.8, eaves, 6.6], ...wide(chancel, -12, 0), [-12.8, eaves, -6.6]],
      ROOF,
    ),
    // wing and sacristy on both sides of the choir
    block(-15, -7.6, 0, 13.7, -3, eaves, WALL),
    gableZ(8.4, 4, 14, ROOF).translate(-11.3, eaves - 0.3, 7),
    slab(
      [
        [-3.7, 0],
        [3.7, 0],
        [0, 3.7],
      ],
      0.3,
      WALL,
    ).translate(-11.3, eaves - 0.3, 13.95),
    block(-8.4, -2.9, -10.6, 0, -3, 7, WALL),
    gableZ(6.2, 3, 11, ROOF).translate(-5.65, 7, -5.4),
    block(-7.7, -3.1, 5, 10.2, -3, 5.5, WALL),
    gableZ(5.2, 2.4, 6, ROOF).translate(-5.4, 5.5, 7.6),
    // chapel towards the road
    walls([[4.3, 0], [16.1, 0], ...apse], -4, eaves, WALL),
    gableZ(12.6, rise, 10.6, ROOF).translate(10.2, eaves, 5.3),
    fan([10.2, eaves + rise, 10.5], [[16.5, eaves, 10.5], ...wide(apse, 10.2, 9), [3.9, eaves, 10.5]], ROOF),
    // grey corner stones
    ...[...chancel.slice(1, 3), ...apse].map(([x, z]) =>
      column(0.35, 0.35, eaves + 3, GREY, 8).translate(x, -3.1, z),
    ),
    ...tall(10.5, 15.3, FRONT),
    ...tall(15.0, 13.5, Math.atan2(3.5, 2.6)),
    ...tall(5.8, 13.5, -Math.atan2(3.5, 3.3)),
    ...tall(16.1, 6, RIGHT),
    ...tall(0.6, 7.6, FRONT),
    ...tall(-16.7, 4.1, -Math.atan2(3.2, 3.8)),
    ...tall(-18.6, -0.2, LEFT),
    ...tall(-15.6, -4.8, BACK + Math.atan2(3.1, 5.1)),
    ...[-0.5, 4, 8].flatMap((x) => tall(x, -7.9, BACK)),
    ...at(win(1.1, 1.5), -9.6, 4, 13.7),
    ...at(win(1.1, 1.5), -13, 4, 13.7),
    ...at(win(1, 1.3), -11.3, 8.6, 13.97),
    ...at(turret(2.9), 10.9, eaves + rise, 8.5),
    ...at(turret(2.3), -10.4, eaves + rise, 0),
    // tower of grey stone, baroque copper bell, red lantern and onion
    ...at(
      [
        box(5.9, 30, 5.9, GREY).translate(0, -4, 0),
        ...repeat(14, (i) =>
          [-1, 1].flatMap((a) =>
            [-1, 1].map((b) =>
              box(i % 2 ? 1.5 : 0.9, 0.85, i % 2 ? 0.9 : 1.5, 0xb3b1a7).translate(
                a * (i % 2 ? 2.25 : 2.55),
                -1 + i * 1.9,
                b * (i % 2 ? 2.55 : 2.25),
              ),
            ),
          ),
        ),
        box(6.5, 0.45, 6.5, 0xb3b1a7).translate(0, 25.8, 0),
        facets(
          [
            [3.55, 26.2],
            [3.2, 26.7],
            [2.75, 28],
            [2.35, 29.4],
            [1.9, 30.1],
            [1.9, 30.5],
          ],
          0x547069,
        ),
        facets(
          [
            [1.0, 30.4],
            [1.0, 33],
          ],
          0x2a1512,
          8,
        ),
        ...repeat(8, (i) =>
          at(box(0.4, 2.6, 0.4, 0x9c372c).translate(0, 30.4, 1.6), 0, 0, 0, ((i + 0.5) * Math.PI) / 4),
        ),
        facets(
          [
            [1.55, 30.4],
            [1.6, 31.1],
            [1.5, 31.1],
          ],
          0x9c372c,
          8,
        ),
        turned(
          [
            [2, 32.8],
            [2, 33.1],
            [1.65, 33.3],
            [1.95, 34.3],
            [1.7, 35.4],
            [0.9, 36.4],
            [0.3, 36.9],
            [0.1, 37.9],
          ],
          0x547069,
          16,
        ),
        ...cross(37.7, 3.2, 0.32),
        ...[FRONT, RIGHT, BACK, LEFT].flatMap((t) =>
          at(
            [
              ...clock(2.7, 0xa9301f, 0xa9301f, PAINT.gold).map((g) => g.translate(0, 19.9, 3)),
              ...[-0.65, 0.65].flatMap((x) =>
                arch(0.75, 3.4, 0x23302c, 0xb9b7ad).map((g) => g.translate(x, 21.8, 2.97)),
              ),
              box(0.4, 1.3, 0.12, PAINT.glass).translate(0, 14, 2.95),
            ],
            0,
            0,
            0,
            t,
          ),
        ),
      ],
      tx,
      0,
      tz,
    ),
  ]);
}

/* -------------------------------------------------------------- Weissenstein */

const SHUTTER = 0x6f9482;
const ALU = 0x8f9296;

/** Rows of windows on a wall facing +z: x positions, sill heights. */
const windows = (xs: readonly number[], ys: readonly number[], shutter?: Colour, w = 1.05, h = 1.55): Geo[] =>
  ys.flatMap((y) => xs.flatMap((x) => win(w, h, shutter).map((g) => g.translate(x, y, 0))));

/** House with its gables to ±z: walls, roof, and the wall surface of the gables. */
function gableHouse(
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  eaves: number,
  top: number,
  wall: Colour,
): Geo[] {
  const w = x1 - x0;
  const line: P2[] = [
    [-w / 2, -4],
    [w / 2, -4],
    [w / 2, eaves],
    [0, top - 0.35],
    [-w / 2, eaves],
  ];
  const k = (top - eaves) / (w / 2);
  const over = 0.9;
  const roof: P2[] = [
    [-w / 2 - over, eaves - over * k],
    [0, top - 0.3],
    [w / 2 + over, eaves - over * k],
    [w / 2 + over, eaves - over * k + 0.4],
    [0, top + 0.15],
    [-w / 2 - over, eaves - over * k + 0.4],
  ];
  const cx = (x0 + x1) / 2;
  return [
    slab(line, z1 - z0, wall).translate(cx, 0, z1),
    slab(roof, z1 - z0 + 1.6, 0x57524c).translate(cx, 0, z1 + 0.8),
  ];
}

/** Dormer with a little gable, front at z = 0. */
const dormer = (): Geo[] => [
  box(1.5, 1.5, 3, SHINGLE).translate(0, 0, -1.5),
  gableZ(2.1, 0.9, 3.5, 0x3f3c39).translate(0, 1.5, -1.5),
  box(0.95, 1.1, 0.1, PAINT.glass).translate(0, 0.25, 0.03),
];

/** Top station of the gondola lift: a barrel roof with a glazed front. */
function station(): Geo[] {
  const [a, b, len, foot] = [8.9, 9.6, 23.5, 4.2];
  const half = (r: number, n = 20): P2[] =>
    Array.from({ length: n + 1 }, (_, i) => {
      const t = (Math.PI * i) / n;
      return [a * r * Math.cos(t), foot + b * r * Math.sin(t)] as const;
    });
  const front = len / 2;
  const inY = (x: number, r: number) => foot + b * r * Math.sqrt(Math.max(0, 1 - (x / (a * r)) ** 2));
  return [
    slab(half(1), len, ALU).translate(0, 0, front),
    ...repeat(11, (i) => slab(half(1.02), 0.3, 0x777a7e).translate(0, 0, front - 1 - i * 2.1)),
    slab(half(0.93), 0.5, 0x46565f).translate(0, 0, front + 0.3),
    ...[-6.9, -5.2, -3.5, -1.75, 0, 1.75, 3.5, 5.2, 6.9].map((x) =>
      bar([x, foot, front + 0.42], [x, inY(x, 0.93), front + 0.42], 0.09, 0xc9ccce, 4),
    ),
    ...[1.5, 3, 4.5, 6, 7.5].map((y) => {
      const x = a * 0.93 * Math.sqrt(1 - (y / (b * 0.93)) ** 2);
      return bar([-x, foot + y, front + 0.42], [x, foot + y, front + 0.42], 0.07, 0xc9ccce, 4);
    }),
    block(-7.8, 7.8, -front + 1, front - 0.6, -7, foot, PAINT.concrete),
    block(-8.9, 8.9, -front, front, foot - 0.4, foot + 0.05, 0xb9b8b2),
    ...[-5.5, -2.8, 2.8, 5.5].map((x) => box(1.6, 1.3, 0.1, PAINT.glass).translate(x, 1.8, front - 0.57)),
    box(2, 2.6, 0.1, 0x8d2a20).translate(0, 0.3, front - 0.57),
  ];
}

function weissenstein(): THREE.Object3D {
  const mainEaves = 7.4;
  const step = (x0: number, n: number, d: number) => Array.from({ length: n }, (_, i) => x0 + i * d);
  return model([
    // event hall of glass
    block(-53.3, -32, -8, 24.4, -6, 1, 0xb3a98f),
    block(-53, -32.3, -7.7, 24.1, 1, 8, 0x4b5c64),
    block(-53.15, -32.15, -7.85, 0, 1, 8, WALL),
    block(-32.2, -32.05, 0, 24.2, 1, 8, WALL),
    block(-54, -31.4, -8.8, 25.2, 8, 9, WALL),
    ...repeat(10, (i) => box(0.14, 7, 0.14, 0xc9ccce).translate(-53 + i * 2.3, 1, 24.3)),
    ...repeat(10, (i) => box(0.14, 7, 0.14, 0xc9ccce).translate(-53.2, 1, 2 + i * 2.45)),
    block(-32, -23.2, -6.8, 5.5, -4, 4.4, 0x66767d),
    block(-32.2, -23, -7.2, 5.9, 4.4, 5, WALL),
    ...repeat(5, (i) => box(0.14, 4.4, 0.14, 0xc9ccce).translate(-31.2 + i * 1.8, 0, 5.7)),
    // eastern gable house with its shingled front wing
    ...gableHouse(-23.4, -9.6, -8.3, 6.4, 9, 14.6, WALL),
    ...at(windows([-5, -2.5, 2.5, 5], [6.6], SHUTTER), -16.5, 0, 6.4),
    ...at(windows([0], [10], SHUTTER), -16.5, 0, 6.4),
    ...at(windows([-4.5, 0, 4.5], [0.8, 3.8, 6.8], SHUTTER), -16.5, 0, -8.3, BACK),
    ...at(windows([-1.5, 1.5], [10], SHUTTER), -16.5, 0, -8.3, BACK),
    ...gableHouse(-22.6, -10, 6.3, 17, 5.6, 10.2, SHINGLE),
    ...at(windows([-3.6, 0, 3.6], [3.9]), -16.3, 0, 17),
    ...at(windows([0], [6.6]), -16.3, 0, 17),
    ...at(windows([-3, 0, 3], [3.6]), -10, 0, 11.6, RIGHT),
    // low link
    block(-9.8, -1.2, -7.7, 1.6, -3, 7.4, 0xdcd6bf),
    hip(9, 1.4, 10.2, 7, 0x57524c).translate(-5.5, 7.4, -3),
    ...at(windows([-2.7, 0, 2.7], [1, 4.4], SHUTTER), -5.5, 0, 1.6),
    // old spa house: long, two floors under a tall hipped roof
    block(-1.3, 31.8, -10, 6.5, -4, mainEaves, WALL),
    block(-1.3, 9.6, -10, 9.3, -4, mainEaves, WALL),
    facetsRoof(-2.1, 32.6, -10.9, 7.4, mainEaves, 2.1, 1.2, 0x5b544d),
    facetsRoof(5.6, 24.4, -9, 5.2, mainEaves + 2, 4.3, 5.6, 0x625a52),
    facetsRoof(-2.1, 10.4, -3, 10.2, mainEaves + 0.05, 3.9, 5.6, 0x5f5750),
    ...[6.3, 13, 19.8, 25.5].flatMap((x) => at(dormer(), x, mainEaves + 1.5, 6.3)),
    ...[3, 9, 15, 21, 27].flatMap((x) => at(dormer(), x, mainEaves + 1.5, -9.7, BACK)),
    ...at(windows([-3.9, -1.3, 1.3, 3.9], [1, 4.6], SHUTTER), 4.1, 0, 9.3),
    ...at(windows(step(11.4, 8, 2.65), [4.6], SHUTTER), 0, 0, 6.5),
    ...at(windows(step(22, 4, 2.65), [1], SHUTTER), 0, 0, 6.5),
    ...at(windows(step(-14.5, 12, 2.65), [4.6], SHUTTER), 15.2, 0, -10, BACK),
    ...at(windows([-1.5, 1.5], [1, 4.6], SHUTTER), -1.3, 0, 5.5, LEFT),
    block(10, 20.6, 6.4, 8.9, -3, 3.4, 0x586a73),
    block(9.8, 20.8, 6.4, 9.1, 3.4, 3.7, WALL),
    ...repeat(8, (i) => box(0.12, 3.4, 0.12, WALL).translate(10 + i * 1.5, 0, 9.05)),
    box(0.9, 1.6, 0.9, 0x9a958a).translate(15, mainEaves + 5.6, -2),
    // link and shingled annexe
    block(31.5, 40.2, -8.2, 3, -4, 7, WALL),
    hip(9.6, 2.2, 12, 8, 0x57524c).translate(36, 7, -2.6),
    block(30.4, 44.6, 2.8, 14, -5, 6.4, SHINGLE),
    block(30, 45, 2.4, 14.4, 6.4, 6.8, 0x494c50),
    ...at(windows(step(-5.6, 8, 1.6), [3.9], undefined, 0.9, 1.2), 37.5, 0, 14),
    ...at(windows([-4, -1], [0.3], undefined, 1.2, 1.5), 37.5, 0, 14),
    // tall western gable house
    ...gableHouse(40.1, 53.2, -8.8, 10.7, 10.8, 17, WALL),
    block(53.15, 53.28, -8.8, 10.7, -4, 10.1, SHINGLE),
    ...at(windows([2.4, 5], [0.9], SHUTTER), 46.6, 0, 10.7),
    ...at(windows([-4.4, 0, 4.4], [6.9, 9.5], SHUTTER), 46.6, 0, 10.7),
    ...at(windows([0, 4.4], [4.2], SHUTTER), 46.6, 0, 10.7),
    ...at(windows([-1.2, 1.2], [12.5], SHUTTER), 46.6, 0, 10.7),
    ...at(windows([-4.4, 0, 4.4], [0.8, 4.2, 7.4], SHUTTER), 46.6, 0, -8.8, BACK),
    ...at(windows([-1.2, 1.2], [11], SHUTTER), 46.6, 0, -8.8, BACK),
    ...at(windows(step(-7, 5, 3.5), [5.2, 8], undefined), 53.28, 0, 1, RIGHT),
    ...repeat(5, (i) => at(arch(1.2, 2.5, PAINT.glass, GREY), 53.28, 0.7, -6 + i * 3.5, RIGHT)),
    ...[-4, 1, 6].flatMap((z) => at(dormer(), 51.3, 11.6, z, RIGHT)),
    ...at(vane(17, 2, 0.15), 46.6, 0, 9.5),
    // lift station, lower on the slope and turned to the north
    ...at(station(), 64.3, -9.1, 25.8, -0.536),
  ]);
}

/** Hipped roof over a rectangle: `inset` is how far the ridge ends stand in from the short sides. */
function facetsRoof(
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y: number,
  rise: number,
  inset: number,
  colour: Colour,
): Geo {
  // a low hip is cut off flat so that the steeper part can stand on it
  const m = (z0 + z1) / 2;
  if (rise < 3) {
    const k = (z1 - z0) / 2 - 2.6;
    const ring = (dx: number, z: number, h: number) => [x0 + dx, h, m - z, x1 - dx, z] as const;
    const A = ring(0, (z1 - z0) / 2, y);
    const B = ring(inset * 2.6, k, y + rise);
    const P = (r: readonly number[], i: number): P3 =>
      [
        [r[0]!, r[1]!, m + r[4]!],
        [r[3]!, r[1]!, m + r[4]!],
        [r[3]!, r[1]!, m - r[4]!],
        [r[0]!, r[1]!, m - r[4]!],
      ][i % 4] as unknown as P3;
    const v: number[] = [];
    for (let i = 0; i < 4; i++) {
      v.push(...P(A, i), ...P(A, i + 1), ...P(B, i + 1), ...P(A, i), ...P(B, i + 1), ...P(B, i));
    }
    v.push(...P(B, 0), ...P(B, 1), ...P(B, 2), ...P(B, 0), ...P(B, 2), ...P(B, 3));
    v.push(...P(A, 0), ...P(A, 2), ...P(A, 1), ...P(A, 0), ...P(A, 3), ...P(A, 2));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
    g.computeVertexNormals();
    return paint(g, colour);
  }
  const w = x1 - x0;
  return hip(w, rise, z1 - z0, Math.max(0, w - 2 * inset), colour).translate((x0 + x1) / 2, y, m);
}

/* --------------------------------------------------------------- Welschenrohr */

function welschenrohr(): THREE.Object3D {
  const [nave, choir, top] = [7.4, 9, 14];
  const apse: P2[] = [
    [6.3, -18.4],
    [3.3, -21.8],
    [-1.6, -21.8],
    [-4.3, -18.4],
  ];
  const tower = 23;
  // steep gables to east and west, flared at the foot
  const head: P2[] = [
    [-2.75, 0],
    [2.75, 0],
    [2.05, 1.1],
    [1.1, 3.1],
    [0, 5.6],
    [-1.1, 3.1],
    [-2.05, 1.1],
  ];
  const skin: P2[] = [
    [2.95, -0.25],
    [3.05, -0.1],
    [2.25, 1.15],
    [1.28, 3.15],
    [0, 6],
    [-1.28, 3.15],
    [-2.25, 1.15],
    [-3.05, -0.1],
    [-2.95, -0.25],
    [-2.05, 1.1],
    [-1.1, 3.1],
    [0, 5.6],
    [1.1, 3.1],
    [2.05, 1.1],
  ];
  const tall = (x: number, y: number, z: number, turn: number) =>
    at(arch(1.4, 3.7, PAINT.glass, STONE_DARK, true), x, y, z, turn);
  return model([
    block(-6, 7.8, 0, 19, -3, nave, WALL),
    slab(
      [
        [-6.9, 0],
        [6.9, 0],
        [0, top - nave - 0.3],
      ],
      0.4,
      WALL,
    ).translate(0.9, nave, 19),
    gableZ(14.8, top - nave, 25, ROOF).translate(0.9, nave, 6.8),
    // transept with hipped ends
    walls(
      [
        [-9.1, -3],
        [-5.9, 0.3],
        [7.8, 0.3],
        [10.4, -3],
        [10.4, -10.6],
        [7.4, -13.9],
        [-5.6, -13.9],
        [-9.1, -10.4],
      ],
      -4,
      nave,
      WALL,
    ),
    hip(20.6, top - nave - 0.3, 15, 8, ROOF).translate(0.65, nave, -6.8),
    // choir
    walls([[-4.3, -6], [6.3, -6], ...apse], -4, choir, WALL),
    gableZ(11.6, top - choir + 0.4, 12, ROOF).translate(1, choir, -11.8),
    fan(
      [1, top + 0.4, -17.7],
      [
        [6.8, choir, -17.7],
        ...apse.map(([x, z]) => [1 + (x - 1) * 1.08, choir, z * 1.02] as const),
        [-4.8, choir, -17.7],
      ],
      ROOF,
    ),
    block(6.2, 10.3, -18.9, -13.6, -3, 6, WALL),
    gableZ(4.9, 2.4, 6, ROOF).translate(8.3, 6, -16.2),
    ...repeat(3, (i) => [...tall(7.8, 2, 4 + i * 4.6, RIGHT), ...tall(-6, 2, 4 + i * 4.6, LEFT)]),
    ...[-5, -8.6].flatMap((z) => [...tall(10.4, 2, z, RIGHT), ...tall(-9.1, 2, z, LEFT)]),
    ...tall(4.9, 3.2, -20.1, Math.PI - Math.atan2(3.4, 3)),
    ...tall(-3, 3.2, -20.1, Math.PI + Math.atan2(3.4, 2.7)),
    ...at(disc(0.6, PAINT.glass, 0.03), 0.9, 6.4, -21.8, BACK),
    ...tall(-4.3, 3.2, -16, LEFT),
    // slender ridge turret
    ...at(
      [
        facets(
          [
            [0.75, -1],
            [0.7, 1.4],
          ],
          PAINT.copper,
          6,
        ),
        facets(
          [
            [1, 1.3],
            [0.45, 2.1],
            [0.05, 5.6],
          ],
          0x5d8574,
          6,
        ),
        ...cross(5.4, 1.3, 0.14),
      ],
      0.9,
      top,
      -6.5,
    ),
    // porch and tower at the west end
    block(-2.2, 3.8, 19, 21.2, -3, 3, WALL),
    hip(6.8, 1.2, 3.2, 3.6, ROOF).translate(0.8, 3, 20.2),
    ...at(
      [
        box(5.6, 22.6, 4.9, WALL).translate(0, -3, 0),
        box(5.1, tower - 19.5, 4.5, WALL).translate(0, 19.5, 0),
        box(5.75, 0.2, 5.05, STONE_DARK).translate(0, 19.5, 0),
        slab(head, 4.5, WALL).translate(0, tower, 2.25),
        slab(skin, 5, 0x5f8a72).translate(0, tower, 2.5),
        ...cross(tower + 5.9, 1.7, 0.14),
        ...[FRONT, BACK].flatMap((t) =>
          at(
            [
              ...arch(1.9, 2.9, 0x4a4d4b, STONE_DARK, true).map((g) => g.translate(0, 20.2, 2.24)),
              ...repeat(4, (i) => box(1.5, 0.12, 0.1, WALL).translate(0, 20.6 + i * 0.5, 2.5)),
              box(0.35, 1, 0.1, LOUVRE).translate(0, tower + 1.5, 2.28),
              ...clock(2.1, WALL, 0x1e1d1b, WALL).map((g) => g.translate(0, 17.9, 2.46)),
            ],
            0,
            0,
            0,
            t,
          ),
        ),
        ...[RIGHT, LEFT].flatMap((t) =>
          at(
            [
              ...arch(1.9, 2.9, 0x4a4d4b, STONE_DARK, true).map((g) => g.translate(0, 19.9, 2.54)),
              ...clock(2.1, WALL, 0x1e1d1b, WALL).map((g) => g.translate(0, 17.9, 2.81)),
            ],
            0,
            0,
            0,
            t,
          ),
        ),
      ],
      0.8,
      0,
      17,
    ),
  ]);
}

export const LANDMARKS: RouteLandmark[] = [
  {
    name: 'Wallfahrtskirche Oberdorf',
    e: 2604874,
    n: 1230932,
    facing: 73.5,
    replaceM: 20,
    clearM: 24,
    build: oberdorf,
  },
  {
    name: 'Hotel Weissenstein',
    e: 2605340,
    n: 1233451.2,
    facing: 332,
    replaceM: 69,
    build: weissenstein,
  },
  {
    name: 'Kirche St. Theodul, Welschenrohr',
    e: 2606831.1,
    n: 1236759,
    facing: 273.5,
    replaceM: 18.5,
    clearM: 25,
    build: welschenrohr,
  },
  {
    name: 'St. Ursenkathedrale',
    e: 2607640,
    n: 1228596.5,
    facing: 251.4,
    replaceM: 41,
    clearM: 46,
    build: stUrsen,
  },
  {
    name: 'Buristurm',
    e: 2607278.6,
    n: 1228633.6,
    facing: 300,
    replaceM: 3,
    clearM: 12,
    build: buristurm,
  },
  {
    name: 'Bieltor',
    e: 2607277.7,
    n: 1228580.7,
    facing: 273,
    replaceM: 3,
    clearM: 12,
    build: bieltor,
  },
];
