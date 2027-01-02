import * as THREE from 'three';
import { PAINT, bar, box, column, gable, hip, model, paint, repeat, slab, turned } from './kit';
import type { RouteLandmark } from './types';

type Geo = THREE.BufferGeometry;
type Pt = readonly [number, number];

const TAU = Math.PI * 2;
const rad = THREE.MathUtils.degToRad;
const SIDES = [-1, 1] as const;

const BROWN_ROOF = 0x66493a;
const DARK_ROOF = 0x4b4039;
const HELM = 0x4a575d;
const DARK = 0x23282c;

/** Turns a part (front towards +z) by `ry` and puts it at x, y, z. */
const put = (g: Geo, x: number, y: number, z: number, ry = 0): Geo => g.rotateY(ry).translate(x, y, z);

/** The same parts on all four faces of a square tower with half width `h`. */
const faces = (h: number, parts: () => Geo[]): Geo[] =>
  repeat(4, (i) => parts().map((g) => g.translate(0, 0, h).rotateY((i * Math.PI) / 2)));

/** Sharp edges instead of rounded ones. */
const faceted = (g: Geo): Geo => {
  g.computeVertexNormals();
  return g;
};

/** Round-arched panel; its front stands `out` metres before z = 0. */
function arched(w: number, h: number, colour: number, depth = 0.14, out = 0.08): Geo {
  const r = w / 2;
  const top = Array.from({ length: 7 }, (_, i): Pt => {
    const a = (i * Math.PI) / 6;
    return [r * Math.cos(a), h - r + r * Math.sin(a)];
  });
  return slab([[-r, 0], [r, 0], ...top], depth, colour).translate(0, 0, out);
}

/** Pointed Gothic window. */
const lancet = (w: number, h: number, colour: number, out = 0.08): Geo =>
  slab(
    [
      [-w / 2, 0],
      [w / 2, 0],
      [w / 2, h - w * 0.85],
      [w * 0.33, h - w * 0.4],
      [0, h],
      [-w * 0.33, h - w * 0.4],
      [-w / 2, h - w * 0.85],
    ],
    0.14,
    colour,
  ).translate(0, 0, out);

/** Upright disc facing +z. */
const disc = (r: number, colour: number, out = 0.08, sides = 20): Geo =>
  paint(
    new THREE.CylinderGeometry(r, r, 0.14, sides).rotateX(Math.PI / 2).translate(0, 0, out - 0.07),
    colour,
  );

const ball = (r: number, y: number, colour: number = PAINT.gold): Geo =>
  paint(new THREE.SphereGeometry(r, 8, 6).translate(0, y, 0), colour);

/** Clock face with hands. */
const clock = (r: number, face: number, hands: number): Geo[] => [
  disc(r, hands, 0.1),
  disc(r * 0.9, face, 0.16),
  ...repeat(12, (i) =>
    box(r * 0.07, r * 0.2, 0.05, hands)
      .translate(0, r * 0.64, 0.2)
      .rotateZ((i * TAU) / 12),
  ),
  box(r * 0.09, r * 0.72, 0.05, hands)
    .rotateZ(-1)
    .translate(0, 0, 0.22),
  box(r * 0.1, r * 0.5, 0.05, hands)
    .rotateZ(1.1)
    .translate(0, 0, 0.22),
];

/** Flat-topped body with the outline [x, z], from y0 up to y1. */
const prism = (outline: readonly Pt[], y0: number, y1: number, colour: number): Geo =>
  slab(
    outline.map(([x, z]): Pt => [x, -z]),
    y1 - y0,
    colour,
  )
    .rotateX(-Math.PI / 2)
    .translate(0, y1, 0);

/** Roof planes from an open eaves line [x, z] up to one point: the end of a choir. */
function tent(eaves: readonly Pt[], y: number, apex: readonly [number, number, number], colour: number): Geo {
  const top = new THREE.Vector3(...apex);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i + 1 < eaves.length; i++) {
    const a = new THREE.Vector3(eaves[i]![0], y, eaves[i]![1]);
    const b = new THREE.Vector3(eaves[i + 1]![0], y, eaves[i + 1]![1]);
    // wound so that the normal points up
    const up = b.clone().sub(a).cross(top.clone().sub(a)).y > 0;
    pts.push(...(up ? [a, b] : [b, a]), top);
  }
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  g.computeVertexNormals();
  return paint(g, colour);
}

/** Wall along [x, z, top] points, its foot `deep` metres below the top. */
const wall = (
  line: readonly (readonly [number, number, number])[],
  deep: number,
  t: number,
  colour: number,
): Geo[] =>
  line.slice(1).map(([x1, z1, y1], i) => {
    const [x0, z0, y0] = line[i]!;
    const len = Math.hypot(x1 - x0, z1 - z0) + t * 0.8;
    return slab(
      [
        [-len / 2, y0 - deep],
        [len / 2, y1 - deep],
        [len / 2, y1],
        [-len / 2, y0],
      ],
      t,
      colour,
    )
      .translate(0, 0, t / 2)
      .rotateY(-Math.atan2(z1 - z0, x1 - x0))
      .translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
  });

/** Ball and cross on a spire; y = top of the spire. */
const cross = (y: number, h: number, colour: number = PAINT.gold): Geo[] => [
  ball(h * 0.11, y + h * 0.1, colour),
  box(h * 0.05, h, h * 0.05, colour).translate(0, y, 0),
  box(h * 0.45, h * 0.05, h * 0.05, colour).translate(0, y + h * 0.66, 0),
];

// --- Sarnen: Landenberg ----------------------------------------------------------------------------------------------

/** Window shutter in the red and white chevrons of Obwalden; `arch` rounds its top. */
function shutter(w: number, h: number, arch = false): Geo[] {
  const n = Math.round(h / 0.42);
  const step = (h - 0.3) / n;
  return [
    arch ? arched(w, h, 0xe9e5dc) : box(w, h, 0.14, 0xe9e5dc).translate(0, 0, 0.01),
    ...repeat(n, (i) => {
      const y = 0.1 + i * step;
      // narrower under the arch
      const over = arch ? Math.max(0, y + step - (h - w / 2)) : 0;
      const x = Math.sqrt(Math.max(0.01, (w / 2) ** 2 - over ** 2)) - 0.06;
      const rise = (0.28 * x) / (w / 2);
      const t = step * 0.5;
      return slab(
        [
          [-x, y],
          [0, y + rise],
          [x, y],
          [x, y + t],
          [0, y + rise + t],
          [-x, y + t],
        ],
        0.06,
        0xa8281c,
      ).translate(0, 0, 0.13);
    }),
  ];
}

function landenberg(): THREE.Object3D {
  const WALL = 0xe6e0d2;
  const TRIM = 0xaaa79f;
  const ROOF = 0x5d4335;
  const bell: Pt[] = [
    [5.75, 0],
    [5.2, 0.5],
    [4.8, 1.2],
    [4.55, 2.2],
    [4.2, 3.3],
    [3.6, 4.2],
    [2.7, 4.95],
    [1.7, 5.45],
    [0.9, 5.95],
    [0.4, 6.45],
    [0, 7],
  ];
  const outline = (k: number): Pt[] => [
    ...bell.map(([x, y]): Pt => [x + (x ? k : 0), y + k]),
    ...bell
      .slice(0, -1)
      .reverse()
      .map(([x, y]): Pt => [-x - k, y + k]),
  ];
  const gableWall = () => [
    slab(outline(0), 0.5, WALL),
    slab(outline(0.28), 0.4, TRIM).translate(0, 0, -0.08),
    ...SIDES.flatMap((s) => shutter(1.2, 1.8).map((g) => g.translate(s * 1.15, 1.1, 0))),
    // coat of arms
    disc(0.55, TRIM, 0.1, 8).translate(0, 4.35, 0),
  ];
  const turret = (s: -1 | 1) => [
    box(4, 8.8, 4, WALL).translate(0, -4, 0),
    box(4.6, 0.26, 4.6, ROOF).translate(0, 4.8, 0),
    ...SIDES.map((t) => box(0.4, 8.7, 0.3, TRIM).translate(t * 1.85, -4, 1.95)),
    ...shutter(0.95, 2.1, true).map((g) => g.translate(0, 1.1, 2)),
    ...shutter(0.95, 2.1, true).map((g) => put(g, s * 2, 1.1, 0, (s * Math.PI) / 2)),
    faceted(column(1.75, 1.75, 2.3, WALL, 8).rotateY(Math.PI / 8)).translate(0, 5, 0),
    ...repeat(8, (i) =>
      disc(0.28, DARK, 0.04, 8)
        .translate(0, 6.2, 1.62)
        .rotateY((i * Math.PI) / 4),
    ),
    turned(
      [
        [0, 7.2],
        [2.15, 7.2],
        [2.1, 7.4],
        [1.8, 7.6],
        [2.05, 8.2],
        [2.12, 8.8],
        [1.95, 9.5],
        [1.45, 10.2],
        [0.85, 10.8],
        [0.45, 11.5],
        [0.2, 12.3],
        [0.05, 13],
      ],
      0xa93222,
      16,
    ),
    bar([0, 12.8, 0], [0, 14.4, 0], 0.05, PAINT.gold),
    ball(0.17, 13.3),
    box(0.6, 0.3, 0.04, PAINT.gold).translate(0.3, 13.9, 0),
  ];
  return model([
    // gabled house
    box(11, 11.4, 11.6, WALL).translate(0, -4, 0),
    gable(11.3, 6.1, 11.9, ROOF)
      .rotateY(Math.PI / 2)
      .translate(0, 7.3, 0),
    ...gableWall().map((g) => g.translate(0, 7.4, 5.9)),
    ...gableWall().map((g) => put(g, 0, 7.4, -5.9, Math.PI)),
    box(12.2, 0.28, 13, ROOF).translate(0, 7.2, 0),
    ...[-5.35, 5.35].flatMap((x) => [5.72, -5.72].map((z) => box(0.5, 11.2, 0.5, TRIM).translate(x, -4, z))),
    ...repeat(4, (i) =>
      [1.2, 4.6].flatMap((y) => shutter(1.25, 1.9).map((g) => g.translate(-3.6 + i * 2.4, y, 5.8))),
    ),
    ...SIDES.flatMap((s) =>
      [-3.6, -1.2, 1.2].flatMap((z) =>
        shutter(1.1, 1.5).map((g) => put(g, s * 5.5, 5.5, z, (s * Math.PI) / 2)),
      ),
    ),
    // low wings with arcades and an onion-domed turret at each end
    ...SIDES.flatMap((s) => [
      box(5.2, 8.5, 3.6, WALL).translate(s * 7.6, -4, 3),
      hip(5.6, 1, 4.3, 5.6, ROOF).translate(s * 7.5, 4.5, 3),
      ...[6.7, 8.3].flatMap((x) => shutter(1.35, 2.1, true).map((g) => g.translate(s * x, 1.1, 4.8))),
      ...turret(s).map((g) => g.translate(s * 11, 0, 3)),
    ]),
    // wall on the edge of the castle hill
    ...wall(
      [
        [35, -4.5, -0.6],
        [22, 1.6, 0.2],
        [13.4, 6.1, 0.4],
        [-13.4, 6.4, 0.4],
        [-22.6, 3.5, -0.2],
        [-37, -5.3, -0.8],
      ],
      6,
      0.8,
      0x8b877c,
    ),
  ]);
}

// --- Sarnen: parish church with its two turned towers ----------------------------------------------------------------

function stPeterPaul(): THREE.Object3D {
  const YELLOW = 0xd2b378;
  const WHITE = PAINT.white;
  const RED = 0x7a2f24;
  const window = (w: number, h: number) => [
    arched(w + 0.6, h + 0.5, WHITE, 0.14, 0.12).translate(0, -0.2, 0),
    arched(w, h, DARK, 0.1, 0.18),
  ];
  const tower = (s: -1 | 1): Geo[] =>
    [
      box(6.2, 32.2, 6.2, WHITE).translate(0, -4, 0),
      ...[13.4, 18.2].map((y) => box(6.7, 0.4, 6.7, WHITE).translate(0, y, 0)),
      box(7.1, 0.3, 7.1, HELM).translate(0, 28.1, 0),
      ...faces(3.1, () => [
        box(3.9, 11.4, 0.1, YELLOW).translate(0, 1.2, 0.02),
        box(3.9, 4, 0.1, YELLOW).translate(0, 14, 0.02),
        box(3.9, 9, 0.1, YELLOW).translate(0, 18.9, 0.02),
        ...window(1.3, 3).map((g) => g.translate(0, 7, 0)),
        ...clock(1.15, RED, PAINT.gold).map((g) => g.translate(0, 16.2, 0.02)),
        ...window(1.35, 2.5).map((g) => g.translate(0, 19.5, 0)),
        ...window(1.35, 2.7).map((g) => g.translate(0, 23, 0)),
        // eaves that bend up over a round window
        arched(3, 2.6, YELLOW, 0.5, 0.5).translate(0, 26.5, 0),
        arched(3.6, 2.9, HELM, 0.6, 0.44).translate(0, 26.5, 0),
        disc(0.95, WHITE, 0.56).translate(0, 27.4, 0),
        disc(0.7, DARK, 0.62).translate(0, 27.4, 0),
      ]),
      turned(
        [
          [4.1, 28.3],
          [3.3, 28.8],
          [2.95, 29.3],
          [3.25, 30],
          [3.35, 30.7],
          [3.1, 31.4],
          [2.4, 32],
          [1.5, 32.4],
          [1.4, 32.7],
        ],
        HELM,
        16,
      ),
      column(1.3, 1.25, 2.1, RED, 8).translate(0, 32.6, 0),
      ...repeat(8, (i) =>
        arched(0.5, 1.2, DARK)
          .translate(0, 33.1, 1.2)
          .rotateY(((i + 0.5) * Math.PI) / 4),
      ),
      turned(
        [
          [1.95, 34.6],
          [1.45, 34.95],
          [1.35, 35.3],
          [1.6, 35.8],
          [1.45, 36.4],
          [0.8, 36.9],
          [0.3, 37.3],
          [0.12, 38.2],
          [0.04, 39.4],
        ],
        HELM,
        16,
      ),
      ...cross(39.2, 2),
    ].map((g) => put(g, s * 9.75, 0, 11.7, s * rad(23)));
  return model([
    ...SIDES.flatMap(tower),
    // front between the towers
    slab(
      [
        [-7, -4],
        [7, -4],
        [7, 14.6],
        [6.5, 15],
        [5.9, 16.2],
        [5.7, 19.4],
        [0, 24.2],
        [-5.7, 19.4],
        [-5.9, 16.2],
        [-6.5, 15],
        [-7, 14.6],
      ],
      1.2,
      YELLOW,
    ).translate(0, 0, 12.6),
    ...[8.6, 14.7].map((y) => box(13.6, 0.4, 1, WHITE).translate(0, y, 12.45)),
    box(12.2, 0.4, 1, WHITE).translate(0, 19.2, 12.45),
    ...SIDES.flatMap((s) => [
      box(7.7, 0.45, 1, WHITE)
        .rotateZ(-s * 0.7)
        .translate(s * 2.95, 21.5, 12.45),
      ...[1.9, 4.6].flatMap((x) => [box(0.8, 23.2, 0.3, WHITE).translate(s * x, -4, 12.65)]),
      ...window(1.1, 2.6).map((g) => g.translate(s * 3.25, 10.2, 12.6)),
      arched(1.5, 3, PAINT.darkWood).translate(s * 3.25, 0, 12.62),
    ]),
    ...window(1.5, 3).map((g) => g.translate(0, 10.2, 12.6)),
    ...window(1.1, 2.2).map((g) => g.translate(0, 15.8, 12.6)),
    arched(3, 5.6, WHITE, 0.4, 0.2).translate(0, 0, 12.6),
    arched(2.2, 4.8, PAINT.darkWood, 0.2, 0.3).translate(0, 0, 12.6),
    ...repeat(5, (i) =>
      box(13 + i * 0.3, 2.3, 1.2 + i * 0.9, PAINT.granite).translate(0, -2.4 - i * 0.18, 13),
    ),
    // nave with its cross roofs
    box(21.6, 17, 39.4, WHITE).translate(0, -4, -8),
    gable(40.4, 10.8, 23.2, BROWN_ROOF)
      .rotateY(Math.PI / 2)
      .translate(0, 12.7, -8.2),
    box(24, 17, 10.6, WHITE).translate(0, -4, -15.5),
    hip(25.4, 6.8, 12, 11.5, BROWN_ROOF).translate(0, 12.75, -15.5),
    ...SIDES.flatMap((s) => [
      ...[-24.6, -5.5, 0, 5.5].flatMap((z) => [
        put(box(3.4, 10.4, 0.1, YELLOW), s * 10.82, 1.2, z, Math.PI / 2),
        ...window(1.7, 6).map((g) => put(g, s * 10.82, 3.8, z, (s * Math.PI) / 2)),
      ]),
      put(box(8.6, 10.4, 0.1, YELLOW), s * 12.02, 1.2, -15.5, Math.PI / 2),
      ...[-2, 2].flatMap((z) =>
        window(1.7, 6).map((g) => put(g, s * 12.02, 3.8, z - 15.5, (s * Math.PI) / 2)),
      ),
    ]),
    // choir
    prism(
      [
        [-6.6, -27],
        [-6.6, -32],
        [-3.2, -35.4],
        [3.2, -35.4],
        [6.6, -32],
        [6.6, -27],
      ],
      -3,
      13.5,
      WHITE,
    ),
    gable(6, 8, 14.4, BROWN_ROOF)
      .rotateY(Math.PI / 2)
      .translate(0, 13.5, -29.2),
    tent(
      [
        [-7.2, -32.2],
        [-3.5, -36],
        [3.5, -36],
        [7.2, -32.2],
      ],
      13.5,
      [0, 21.5, -32.2],
      BROWN_ROOF,
    ),
  ]);
}

// --- Giswil ------------------------------------------------------------------------------------------------------------

function stLaurentius(): THREE.Object3D {
  const WHITE = PAINT.white;
  const SPIRE = 0x4f5a5c;
  const TILES = 0x70503d;
  const FRAME = 0xb9b3a6;
  const window = (w: number, h: number) => [
    arched(w + 0.4, h + 0.35, FRAME, 0.14, 0.06).translate(0, -0.15, 0),
    arched(w, h, DARK, 0.1, 0.11),
  ];
  const tower = [
    box(5.5, 22.4, 5.5, WHITE).translate(0, -4, 0),
    // four clock gables that carry the needle spire
    ...repeat(2, (i) =>
      gable(6.1, 4.7, 6.1, SPIRE)
        .rotateY((i * Math.PI) / 2)
        .translate(0, 18.2, 0),
    ),
    ...faces(2.75, () => [
      slab(
        [
          [-2.7, 18.1],
          [2.7, 18.1],
          [0, 22.3],
        ],
        0.3,
        WHITE,
      ).translate(0, 0, 0.36),
      ...clock(1.15, 0x20303c, PAINT.gold).map((g) => g.translate(0, 19.4, 0.36)),
      ...SIDES.flatMap((s) => window(0.8, 2.5).map((g) => g.translate(s * 0.72, 14, 0))),
      ...[4, 8.5].map((y) => box(0.4, 1.3, 0.1, DARK).translate(0, y, 0.02)),
      ball(0.2, 23.2).translate(0, 0, 0.2),
    ]),
    ...repeat(4, (i) =>
      ball(0.16, 18.2)
        .translate(2.95, 0, 2.95)
        .rotateY((i * Math.PI) / 2),
    ),
    faceted(
      turned(
        [
          [2.5, 19.6],
          [1.5, 22.6],
          [1.05, 26.5],
          [0.05, 36.6],
        ],
        SPIRE,
        8,
      ),
    ),
    ...cross(36.4, 2.4),
  ].map((g) => g.translate(8.45, 0, -2.8));
  const ossuary = [
    box(6.6, 7.4, 8.4, WHITE).translate(0, -3, 0),
    gable(9, 3.8, 7.6, TILES)
      .rotateY(Math.PI / 2)
      .translate(0, 4.3, 0.1),
    column(2.9, 2.9, 7.2, WHITE, 8).translate(0, -3, -4),
    faceted(column(3.5, 0.02, 3.5, TILES, 8)).translate(0, 4.2, -4),
    ...SIDES.flatMap((s) => window(0.9, 2).map((g) => put(g, s * 3.3, 1.3, 0.5, (s * Math.PI) / 2))),
    arched(1.5, 2.6, PAINT.darkWood).translate(0, 0, 4.2),
    // red ridge turret
    box(0.9, 1.9, 0.9, 0x93402c).translate(0, 7.4, -2.6),
    turned(
      [
        [0.95, 9.2],
        [0.5, 9.8],
        [0.28, 10.8],
        [0.03, 12.6],
      ],
      0x93402c,
      8,
    ).translate(0, 0, -2.6),
    ...cross(12.5, 1.1).map((g) => g.translate(0, 0, -2.6)),
  ].map((g) => put(g, 19.4, 0, 1.6, rad(6)));
  return model([
    ...tower,
    ...ossuary,
    // nave
    box(16.6, 13, 26.6, WHITE).translate(-1.2, -4, 6.5),
    gable(27.6, 9, 18, TILES)
      .rotateY(Math.PI / 2)
      .translate(-1.2, 8.9, 6.4),
    slab(
      [
        [-8.3, 8.9],
        [8.3, 8.9],
        [0, 17.1],
      ],
      0.3,
      WHITE,
    ).translate(-1.2, 0, 20.3),
    ...SIDES.flatMap((s) =>
      [3.2, 8.6, 14].flatMap((z) =>
        window(1.4, 3.9).map((g) => put(g, -1.2 + s * 8.3, 3, z, (s * Math.PI) / 2)),
      ),
    ),
    // front: porch, door and round window
    ...[-4.6, 4.6].flatMap((x) => window(1.2, 3).map((g) => g.translate(-1.2 + x, 3.4, 19.8))),
    disc(1, FRAME, 0.1).translate(-1.2, 11.4, 20.3),
    disc(0.8, DARK, 0.16).translate(-1.2, 11.4, 20.3),
    box(5, 6, 2.6, WHITE).translate(-1.2, -2, 21),
    hip(5.8, 1.7, 3.6, 2.6, TILES).translate(-1.2, 3.9, 21.1),
    arched(1.9, 3, PAINT.darkWood).translate(-1.2, 0, 22.3),
    // choir with its tall tent roof, sacristy and side chapel
    prism(
      [
        [-5.6, -6],
        [-5.6, -14.2],
        [-3, -18],
        [2.4, -18],
        [5, -14.2],
        [5, -6],
      ],
      -6,
      9,
      WHITE,
    ),
    tent(
      [
        [-9.9, -7.4],
        [-6.2, -7.8],
        [-6.2, -14.4],
        [-3.3, -18.7],
        [2.7, -18.7],
        [5.6, -14.4],
        [5.6, -7.8],
        [7.4, -7.4],
      ],
      8.9,
      [-1.2, 17.9, -7.4],
      TILES,
    ),
    put(disc(0.75, DARK, 0.1), -0.3, 6.3, -18, Math.PI),
    ...SIDES.map((s) => put(arched(1.2, 3.6, DARK), -0.3 + s * 4, 3, -16.1, Math.PI - s * 0.97)),
    box(5, 10, 7.2, WHITE).translate(-8.2, -4, -10.8),
    hip(5.9, 3, 8.2, 0, TILES).translate(-8.1, 5.9, -10.8),
    box(7, 10, 8.2, WHITE).translate(8.8, -4, -10),
    hip(8, 3.2, 9.2, 0, TILES).translate(8.9, 5.9, -10.1),
    ...[-12.6, -9].map((z) => put(box(1, 1.6, 0.14, DARK), -10.7, 2.6, z, -Math.PI / 2)),
    ...[7, 10.6].map((x) => put(box(1, 1.6, 0.14, DARK), x, 2.6, -14.1, Math.PI)),
    // churchyard wall around the hilltop
    ...wall(
      [
        [-16, -17.9, -3.2],
        [-0.6, -20.4, -1.4],
        [16.7, -16.2, -1.2],
        [33, -5.6, -1.2],
        [32, 1, -1],
        [28.9, 10.1, -0.6],
        [14, 23.3, -0.8],
        [-8, 23.6, -1.3],
      ],
      4,
      0.7,
      0x8f8b80,
    ),
  ]);
}

// --- Lungern: church on its rock with the terraces -----------------------------------------------------------------------

/** Steps of a stair that climbs from y0 (at z0) to y1 (at z1). */
const stairs = (w: number, x: number, z0: number, y0: number, z1: number, y1: number, n: number): Geo[] =>
  repeat(n, (i) => {
    const d = (z0 - z1) / n;
    return box(w, 2, d, 0xa39d8c).translate(x, y0 + ((y1 - y0) * (i + 1)) / n - 2.03, z0 - (i + 0.5) * d);
  });

/** Rough blocks on the face of a big wall from a to b ([x, z], outside = left hand turned to +z); five greys. */
function masonry(a: Pt, b: Pt, top: number, bottom: number): Geo[] {
  const tones = [0x8a867c, 0x96928a, 0xa19d92, 0xaba699, 0x7f7c74];
  const quads: number[][] = tones.map(() => []);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let k = Math.round(a[0] * 7 + a[1] * 13 + 5000);
  const random = () => {
    k = (k * 1103 + 12345) % 65536;
    return k / 65536;
  };
  const ROW = 0.95;
  for (let y = top; y - ROW > bottom; y -= ROW) {
    for (let x = -random(); x < len;) {
      const w = 1.3 + random() * 1.5;
      const [x0, x1] = [Math.max(0, x), Math.min(len, x + w - 0.09)];
      if (x1 > x0)
        quads[Math.floor(random() * tones.length)]!.push(
          ...[x0, y - ROW + 0.09, 0, x1, y - ROW + 0.09, 0, x1, y, 0],
          ...[x0, y - ROW + 0.09, 0, x1, y, 0, x0, y, 0],
        );
      x += w;
    }
  }
  return quads
    .map((list, i) => ({ list, colour: tones[i]! }))
    .filter((q) => q.list.length)
    .map(({ list, colour }) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(list), 3));
      g.computeVertexNormals();
      return paint(g, colour)
        .translate(0, 0, 0.07)
        .rotateY(-Math.atan2(b[1] - a[1], b[0] - a[0]))
        .translate(a[0], 0, a[1]);
    });
}

function herzJesu(): THREE.Object3D {
  const STONE = 0xb7b3a7;
  const TRIM = 0xc8c3b4;
  const RENDER = 0xa2967e;
  const SLATE = 0x66717a;
  const GLASS = 0x2b333d;
  const WALLS = 0x6c6a63;
  const GRASS = 0x59743c;
  /** Axis of the great stairs. */
  const X = 1.1;
  /** One terrace from z0 (next to the church) to z1, with a notch for the stairs; xa/xb = its sides at z0, xc/xd at z1. */
  const terrace = (
    [z0, xa, xb]: readonly [number, number, number],
    [z1, xc, xd]: readonly [number, number, number],
    y: number,
    flight: number,
  ): Geo[] => {
    const notch = 2.2;
    const shape: Pt[] = [
      [xa, z0],
      [xc, z1],
      [X - notch, z1],
      [X - notch, z1 - flight],
      [X + notch, z1 - flight],
      [X + notch, z1],
      [xd, z1],
      [xb, z0],
    ];
    return [
      prism(shape, -21, y, WALLS),
      // parapets
      ...[0, 1, 2, 4, 5, 6].flatMap((i) => {
        const [a, b] = [shape[i]!, shape[i + 1]!];
        return wall(
          [
            [a[0], a[1], y + 0.95],
            [b[0], b[1], y + 0.95],
          ],
          1.3,
          0.36,
          STONE,
        );
      }),
      // rough stones on the outside
      ...masonry([xd, z1], [xb, z0], y - 0.4, y - 11),
      ...masonry([xa, z0], [xc, z1], y - 0.4, y - 8),
      ...masonry([xc, z1], [X - notch, z1], y - 0.4, y - 7),
      ...masonry([X + notch, z1], [xd, z1], y - 0.4, y - 7),
      // beds on both sides of the middle path
      ...SIDES.map((s) => {
        const [a, b] = s < 0 ? [xa, xc] : [xb, xd];
        return prism(
          [
            [X + s * 2.6, z0 + 1],
            [a - s * 1.4, z0 + 1],
            [b - s * 1.4, z1 - 1.3],
            [X + s * 2.9, z1 - 1.3],
          ],
          y - 0.4,
          y + 0.12,
          GRASS,
        );
      }),
    ];
  };
  const tower = [
    box(5.4, 24, 5.4, RENDER).translate(0, -5, 0),
    ...SIDES.flatMap((s) => SIDES.map((t) => box(1.25, 24, 1.25, STONE).translate(s * 2.45, -5, t * 2.45))),
    box(6.5, 0.5, 6.5, TRIM).translate(0, 18.9, 0),
    box(4.9, 6.8, 4.9, STONE).translate(0, 19.2, 0),
    box(5.7, 0.35, 5.7, TRIM).translate(0, 25.8, 0),
    ...faces(2.45, () => [
      box(3, 5.9, 0.1, RENDER).translate(0, 19.8, 0.03),
      ...SIDES.map((s) => lancet(1.05, 5, DARK, 0.14).translate(s * 0.72, 20.1, 0)),
      box(0.24, 4.6, 0.3, TRIM).translate(0, 20, 0.08),
      // gables at the foot of the spire
      slab(
        [
          [-2.75, 26.1],
          [2.75, 26.1],
          [0, 30.1],
        ],
        0.3,
        TRIM,
      ).translate(0, 0, 0.3),
      slab(
        [
          [-2, 26.4],
          [2, 26.4],
          [0, 29.3],
        ],
        0.1,
        RENDER,
      ).translate(0, 0, 0.36),
      ...SIDES.map((s) => lancet(0.5, 1.6, DARK, 0.14).translate(s * 0.33, 26.6, 0.28)),
    ]),
    ...repeat(2, (i) =>
      gable(5.3, 4, 5.5, SLATE)
        .rotateY((i * Math.PI) / 2)
        .translate(0, 26, 0),
    ),
    faceted(
      turned(
        [
          [2.35, 27],
          [1.75, 30],
          [0.06, 44],
        ],
        SLATE,
        8,
      ).rotateY(Math.PI / 8),
    ),
    ...cross(43.8, 3, 0x4c4a42),
    // clocks, great window and portal
    ...[0, -1, 1].flatMap((k) =>
      clock(1.05, 0xe8e4d8, 0x3a3a34).map((g) => g.translate(0, 16.3, 2.7).rotateY((k * Math.PI) / 2)),
    ),
    lancet(2.9, 7.1, TRIM).translate(0, 6.9, 2.75),
    lancet(2.4, 6.5, RENDER, 0.14).translate(0, 7.1, 2.75),
    ...SIDES.map((s) => lancet(0.9, 3.9, GLASS, 0.2).translate(s * 0.55, 7.2, 2.75)),
    disc(0.75, GLASS, 0.2).translate(0, 11.9, 2.75),
    slab(
      [
        [-2, -1],
        [2, -1],
        [2, 5],
        [0, 7.8],
        [-2, 5],
      ],
      0.9,
      TRIM,
    ).translate(0, 0, 3.5),
    lancet(2.2, 4.7, RENDER, 0.1).translate(0, 0, 3.5),
    lancet(1.7, 4.1, PAINT.darkWood, 0.16).translate(0, 0, 3.5),
    disc(0.4, DARK).translate(0, 5.8, 3.5),
    ...SIDES.flatMap((s) => [
      box(0.5, 6, 0.9, STONE).translate(s * 2.15, 0, 3.15),
      column(0.36, 0, 1.2, TRIM, 4).translate(s * 2.15, 6, 3.15),
    ]),
    // stair turrets with pointed caps
    ...SIDES.flatMap((s) =>
      [
        faceted(column(1.5, 1.5, 18.6, STONE, 8).rotateY(Math.PI / 8)).translate(0, -5, 0),
        faceted(column(1.72, 1.72, 0.35, TRIM, 8).rotateY(Math.PI / 8)).translate(0, 10.6, 0),
        faceted(column(1.8, 1.8, 0.3, TRIM, 8).rotateY(Math.PI / 8)).translate(0, 13.4, 0),
        faceted(column(1.85, 0.03, 5.6, 0x3d3a3a, 8).rotateY(Math.PI / 8)).translate(0, 13.7, 0),
        ...repeat(8, (i) =>
          lancet(0.55, 1.9, DARK)
            .translate(0, 11.1, 1.4)
            .rotateY((i * Math.PI) / 4),
        ),
        ...[3, 6.5].map((y) => box(0.3, 1, 0.1, DARK).translate(0, y, 1.4)),
      ].map((g) => g.translate(s * 4, 0, -1)),
    ),
  ];
  return model([
    ...tower,
    // nave
    slab(
      [
        [-10.8, -5],
        [10.8, -5],
        [10.8, 6.9],
        [0, 16.1],
        [-10.8, 6.9],
      ],
      1,
      STONE,
    ).translate(0, 0, -1.3),
    box(21, 11.8, 36, STONE).translate(0, -5, -19.5),
    gable(38, 9.9, 23, DARK_ROOF)
      .rotateY(Math.PI / 2)
      .translate(0, 6.6, -20.6),
    ...SIDES.flatMap((s) => [
      box(0.7, 12.4, 1.3, TRIM).translate(s * 10.9, -5, -1.7),
      box(8.9, 0.35, 0.6, TRIM)
        .rotateZ(-s * 0.706)
        .translate(s * 7.45, 9.65, -1.35),
      box(4.3, 5.4, 0.1, RENDER).translate(s * 7.9, 1, -1.26),
      ...SIDES.flatMap((t) => [
        lancet(1.05, 3, TRIM).translate(s * 7.9 + t * 0.66, 1.8, -1.2),
        lancet(0.8, 2.7, GLASS, 0.14).translate(s * 7.9 + t * 0.66, 1.9, -1.2),
      ]),
      disc(0.8, TRIM, 0.1).translate(s * 7.4, 6.7, -1.2),
      disc(0.6, GLASS, 0.16).translate(s * 7.4, 6.7, -1.2),
      ...repeat(5, (i) => [
        ...[lancet(1.5, 4, TRIM), lancet(1.15, 3.6, GLASS, 0.14)].map((g) =>
          put(g, s * 10.5, 1.6, -4.6 - i * 4.6, (s * Math.PI) / 2),
        ),
        box(0.7, 10.8, 0.8, TRIM).translate(s * 10.7, -5, -6.9 - i * 4.6),
      ]),
      // transept fronts
      slab(
        [
          [-5.9, -5],
          [5.9, -5],
          [5.9, 10.6],
          [0, 16.2],
          [-5.9, 10.6],
        ],
        2,
        STONE,
      )
        .rotateY((s * Math.PI) / 2)
        .translate(s * 12, 0, -32.5),
      ...[lancet(3, 7.6, TRIM), lancet(2.4, 7, GLASS, 0.14)].map((g) =>
        put(g, s * 12, 3, -32.5, (s * Math.PI) / 2),
      ),
      put(disc(0.8, GLASS, 0.1), s * 12, 12.6, -32.5, (s * Math.PI) / 2),
      // choir windows
      ...[-41.5, -44.8].map((z) => put(lancet(1.3, 5.5, GLASS), s * 5.6, 3.4, z, (s * Math.PI) / 2)),
    ]),
    gable(24.8, 6.2, 13, DARK_ROOF).translate(0, 10.4, -32.5),
    box(22, 15.4, 11.6, STONE).translate(0, -5, -32.5),
    prism(
      [
        [-5.6, -37],
        [-5.6, -46.4],
        [-2.5, -50.4],
        [2.5, -50.4],
        [5.6, -46.4],
        [5.6, -37],
      ],
      -4,
      10.4,
      STONE,
    ),
    gable(8.6, 6.2, 12.4, DARK_ROOF)
      .rotateY(Math.PI / 2)
      .translate(0, 10.4, -42.1),
    tent(
      [
        [-6.2, -46.4],
        [-2.8, -51],
        [2.8, -51],
        [6.2, -46.4],
      ],
      10.4,
      [0, 16.6, -46.4],
      DARK_ROOF,
    ),
    // church square on the rock and the terraces with the great stairs
    prism(
      [
        [-17, -38],
        [-16.6, 13.6],
        [16.9, 13.6],
        [16, -14],
      ],
      -14,
      -0.05,
      WALLS,
    ),
    prism(
      [
        [-16.2, -37],
        [-15.9, 13],
        [16.2, 13],
        [15.4, -14],
      ],
      -1,
      0,
      0x9c988d,
    ),
    ...wall(
      [
        [-17, -38, 0.9],
        [-16.6, 13.6, 0.9],
        [-5, 13.6, 0.9],
      ],
      1.2,
      0.36,
      STONE,
    ),
    ...wall(
      [
        [7.2, 13.6, 0.9],
        [16.9, 13.6, 0.9],
        [16, -14, 0.9],
      ],
      1.2,
      0.36,
      STONE,
    ),
    ...masonry([-16.6, 13.6], [16.9, 13.6], -0.35, -5),
    ...masonry([16.9, 13.6], [16, -14], -0.35, -9),
    ...masonry([-17, -38], [-16.6, 13.6], -0.35, -8),
    column(3.3, 3.3, 8, 0x86837b, 20).translate(X, -7, 13.6),
    column(3.5, 3.5, 0.3, TRIM, 20).translate(X, 0.95, 13.6),
    ...SIDES.flatMap((s) => stairs(2, X + s * 4.4, 17.4, -3.8, 13.4, 0, 12)),
    ...terrace([13.6, -16.6, 16.9], [33.4, -12.1, 13.7], -3.85, 6),
    ...stairs(4.4, X, 34.2, -7.65, 27.4, -3.85, 14),
    ...terrace([33.4, -12.1, 13.7], [53.8, -7.3, 9.1], -7.65, 6),
    ...stairs(4.4, X, 54.6, -12.35, 47.8, -7.65, 16),
    ...terrace([53.8, -7.3, 9.1], [75.6, -2.6, 5.4], -12.35, 5),
    ...stairs(4.4, X, 76.4, -18, 70.6, -12.35, 18),
    ...repeat(4, (i) =>
      column(2.6 + i * 0.5, 2.6 + i * 0.5, 2, 0xa39d8c, 20).translate(X, -19.2 - i * 0.28, 75.2),
    ),
    // clipped yews beside the stairs
    ...SIDES.map((s) => column(0.9, 0.15, 5, 0x24402a, 8).translate(X + s * 4.6, -3.9, 31)),
  ]);
}

// --- Brünig ------------------------------------------------------------------------------------------------------------

function bruenigStation(): THREE.Object3D {
  const TIMBER = 0x783a2a;
  const BEAM = 0x43231a;
  const ROOF = 0x6b6058;
  const MANSARD = 0x5b2c22;
  const PLASTER = 0xb9ab8f;
  const WHITE = PAINT.white;
  const pane = (w: number, h: number, shutters = true): Geo[] => [
    box(w + 0.24, h + 0.24, 0.14, WHITE).translate(0, -0.12, 0.02),
    box(w, h, 0.1, PAINT.glass).translate(0, 0, 0.1),
    box(0.07, h, 0.08, WHITE).translate(0, 0, 0.14),
    ...(shutters
      ? SIDES.map((s) => box(w * 0.5, h + 0.16, 0.1, WHITE).translate(s * (w * 0.75 + 0.16), -0.08, 0.08))
      : []),
  ];
  const battens = (w: number, h: number): Geo[] => {
    const n = Math.round(w / 0.9);
    return repeat(n + 1, (i) => box(0.09, h, 0.1, BEAM).translate(-w / 2 + (i * w) / n, 0, 0.03));
  };
  const triangle = (w: number, h: number, colour: number): Geo =>
    slab(
      [
        [-w / 2, 0],
        [w / 2, 0],
        [0, h],
      ],
      0.3,
      colour,
    ).translate(0, 0, 0.05);
  /** Gable roof with dark barge boards. */
  const roof = (w: number, rise: number, d: number): Geo[] => [
    gable(w, rise, d, ROOF),
    ...SIDES.flatMap((s) =>
      SIDES.map((t) =>
        box(0.12, 0.34, Math.hypot(d / 2, rise), BEAM)
          .translate(0, -0.3, 0)
          .rotateX(t * Math.atan2(rise, d / 2))
          .translate(s * (w / 2 + 0.06), rise / 2, t * (d / 4)),
      ),
    ),
  ];
  const house = [
    box(16.2, 1.7, 7.4, PAINT.concrete).translate(0, -1, 0),
    box(16, 5.6, 7.2, TIMBER).translate(0, 0.7, 0),
    box(16.16, 0.22, 7.36, BEAM).translate(0, 3.3, 0),
    ...roof(18, 3.6, 9.2).map((g) => g.translate(0, 6.2, 0)),
    // cross wing
    box(6.4, 7.3, 8.2, TIMBER).translate(-1.6, -1, 0),
    ...roof(10.2, 3.5, 8).map((g) => put(g, -1.6, 6.25, 0, Math.PI / 2)),
    ...[0, Math.PI].flatMap((ry) =>
      [
        triangle(7.6, 3.3, TIMBER).translate(0, 6.27, 5.11),
        ...battens(6.4, 5.4).map((g) => g.translate(0, 0.8, 4.1)),
        ...SIDES.flatMap((s) => pane(0.95, 1.5).map((g) => g.translate(s * 1.5, 4, 4.1))),
        ...SIDES.flatMap((s) => pane(1, 1.6, false).map((g) => g.translate(s * 2, 1.2, 4.1))),
        box(1.2, 2.2, 0.14, BEAM).translate(0, 0.5, 4.12),
        // station sign
        box(4.2, 0.62, 0.12, 0x1f3f7a).translate(0, 3.1, 4.2),
        box(3.3, 0.17, 0.05, WHITE).translate(0, 3.33, 4.29),
      ].map((g) => put(g, -1.6, 0, 0, ry)),
    ),
    ...[-6.5, 3.4, 6].flatMap((x) => [
      ...pane(0.95, 1.4).map((g) => g.translate(x, 4.1, 3.6)),
      ...pane(0.95, 1.5, false).map((g) => g.translate(x, 1.3, 3.6)),
      ...pane(0.95, 1.4).map((g) => put(g, x, 4.1, -3.6, Math.PI)),
    ]),
    // gable end towards the forecourt
    ...[
      triangle(8.8, 3.4, TIMBER).translate(0, 6.22, 1.01),
      ...battens(7.2, 5.4).map((g) => g.translate(0, 0.8, 0)),
      ...SIDES.flatMap((s) => pane(1, 1.5).map((g) => g.translate(s * 1.6, 4.1, 0))),
      ...SIDES.flatMap((s) => pane(1, 1.5, false).map((g) => g.translate(s * 1.6, 1.3, 0))),
    ].map((g) => put(g, 8, 0, 0, Math.PI / 2)),
    box(0.9, 2.4, 0.9, 0x6e5a4e).translate(3.2, 8.2, 0.6),
  ].map((g) => g.translate(-20.3, 0, 8.2));
  const shed = [
    ...battens(5.6, 3.4).map((g) => put(g, -5.5, 0.9, 0, -Math.PI / 2)),
    put(box(1.6, 2.3, 0.12, TIMBER), -5.55, 0.8, 0, -Math.PI / 2),
    box(11, 1.6, 6.6, PAINT.concrete).translate(0, -0.8, 0),
    box(11, 3.6, 5.6, 0x8d7b66).translate(0, 0.8, 0),
    ...battens(11, 3.4).map((g) => g.translate(0, 0.9, 2.8)),
    ...SIDES.map((s) => box(2.3, 2.5, 0.12, TIMBER).translate(s * 2.6, 0.9, 2.9)),
    put(triangle(7, 2.4, 0x8d7b66), -6.11, 4.22, 0, -Math.PI / 2),
    ...roof(12.2, 2.6, 7.4).map((g) => g.translate(0, 4.2, 0)),
  ].map((g) => g.translate(-35.2, 0, 8.2));
  const flat = (x0: number, x1: number, z0: number, z1: number, h: number): Geo[] => {
    const [w, d, x, z] = [x1 - x0, z1 - z0, (x0 + x1) / 2, (z0 + z1) / 2];
    return [
      box(w - 0.9, h + 1, d - 0.9, PLASTER).translate(x, -1, z),
      box(w, 0.42, d, WHITE).translate(x, h, z),
      box(w - 0.4, 0.06, d - 0.4, 0x8b877c).translate(x, h + 0.42, z),
    ];
  };
  const buffet = [
    // low hall with its broad gable towards the pass
    box(33.4, 5.6, 15.6, PLASTER).translate(36, -1, 8.8),
    gable(35, 4.1, 17.8, ROOF).translate(35.9, 4.5, 8.8),
    put(triangle(15.6, 3.6, TIMBER), 53.45, 4.5, 8.8, Math.PI / 2),
    box(0.16, 1, 15, TIMBER).translate(52.75, 3.5, 8.8),
    ...repeat(6, (i) => put(box(1.8, 2.3, 0.14, PAINT.glass), 52.72, 0.8, 2.7 + i * 2.44, Math.PI / 2)),
    // three-storey house with the mansard roof
    box(13.2, 10.6, 7.2, TIMBER).translate(26.4, -1, 8.4),
    box(14.6, 0.35, 8.6, ROOF).translate(26.4, 9.3, 8.4),
    faceted(
      paint(
        new THREE.CylinderGeometry(0.62, Math.SQRT1_2, 3, 4).rotateY(Math.PI / 4).scale(14, 1, 8),
        MANSARD,
      ),
    ).translate(26.4, 11.1, 8.4),
    box(12.6, 0.3, 7.5, ROOF).translate(26.4, 12.6, 8.4),
    ...[0, Math.PI].flatMap((ry) =>
      repeat(4, (i) => [
        ...pane(1, 1.5).map((g) => g.translate(-4.8 + i * 3.2, 7.1, 3.6)),
        box(1.5, 1.9, 1.2, MANSARD).translate(-4.8 + i * 3.2, 10, 3.35),
        ...pane(0.9, 1.3, false).map((g) => g.translate(-4.8 + i * 3.2, 10.25, 3.95)),
      ]).map((g) => put(g, 26.4, 0, 8.4, ry)),
    ),
    ...SIDES.flatMap((s) =>
      [-1.8, 1.8].flatMap((z) =>
        pane(1, 1.5).map((g) => put(g, 26.4 + s * 6.6, 7.1, 8.4 + z, (s * Math.PI) / 2)),
      ),
    ),
    box(1, 5.4, 1, 0x6e5a4e).translate(36, 6.5, 6.5),
    // flat-roofed annexes towards the road
    ...flat(5.6, 18.2, 2.8, 22.2, 3.5),
    ...flat(18.4, 36.6, 17.6, 25, 4.3),
    ...repeat(5, (i) => box(2, 1.4, 0.12, PAINT.glass).translate(20.8 + i * 3.3, 1.7, 24.58)),
    ...repeat(3, (i) => box(2.4, 2.2, 0.12, PAINT.glass).translate(8.4 + i * 3.5, 0.6, 21.78)),
    ...repeat(4, (i) => put(box(2.6, 1.6, 0.12, PAINT.glass), 6.02, 1, 6 + i * 4, -Math.PI / 2)),
  ];
  // yellow bus waiting in the forecourt
  const bus = [
    box(2.5, 2.5, 11, 0xd9a300).translate(0, 0.45, 0),
    box(2.3, 0.14, 10.6, WHITE).translate(0, 2.95, 0),
    box(2.6, 1.05, 10, 0x1b2126).translate(0, 1.6, 0),
    box(2.3, 1.5, 11.1, 0x1b2126).translate(0, 1.25, 0),
    box(2.58, 0.16, 10.6, 0xa01d14).translate(0, 1.1, 0),
    ...SIDES.flatMap((s) =>
      [-3.3, 3].map((z) =>
        paint(
          new THREE.CylinderGeometry(0.5, 0.5, 0.3, 14).rotateZ(Math.PI / 2).translate(s * 1.16, 0.5, z),
          0x17181a,
        ),
      ),
    ),
  ].map((g) => put(g, -3.6, -0.15, 12.5, rad(-14)));
  // masts of the railway behind the station
  const masts = [-33, -6, 21, 46].flatMap((x) => [
    box(0.3, 8.5, 0.3, 0x5d6460).translate(x, -0.5, -1.6),
    bar([x, 7.2, -1.6], [x, 7.2, -6.2], 0.07, 0x5d6460),
    bar([x, 5.6, -1.6], [x, 7.1, -5], 0.05, 0x5d6460),
  ]);
  const forecourt = box(16.5, 0.8, 19.5, 0x77777a)
    .translate(0, -0.8, 0)
    .rotateX(0.022)
    .translate(-3, -0.16, 12.4);
  return model([forecourt, ...house, ...shed, ...buffet, ...bus, ...masts]);
}

// --- Meiringen: church and its tower that stands apart --------------------------------------------------------------------

function michaelskirche(): THREE.Object3D {
  const STONE = 0xa29c8c;
  const WHITE = PAINT.white;
  const SLATE = 0x3b3e42;
  const INK = 0x2b2a26;
  const openings = (n: number, y: number): Geo[] =>
    repeat(n, (i) => {
      const x = (i - (n - 1) / 2) * 1.25;
      return [
        arched(0.95, 2.1, 0xbdb7a6, 0.14, 0.06).translate(x, y - 0.1, 0),
        arched(0.72, 1.85, DARK, 0.1, 0.11).translate(x, y, 0),
      ];
    });
  const hand = (w: number, l: number, angle: number): Geo =>
    box(w, l, 0.08, INK)
      .translate(0, -l * 0.15, 0)
      .rotateZ(angle)
      .translate(0, 20.3, 0.2);
  const tower = [
    box(8, 26, 8, STONE).translate(0, -2.5, 0),
    box(8.5, 5, 8.5, 0x8e897b).translate(0, -2.5, 0),
    ...faces(4, () => [
      ...openings(3, 19.3),
      ...openings(3, 15.3),
      ...openings(3, 11.2),
      ...openings(2, 6.4),
      // clock painted straight on the stones, around the top openings
      ...repeat(12, (i) =>
        box(0.26, 0.8, 0.1, INK)
          .translate(0, 2.05, 0.03)
          .rotateZ((i * TAU) / 12)
          .translate(0, 20.3, 0),
      ),
      hand(0.2, 2.6, -1.5),
      hand(0.24, 1.9, 1.25),
    ]),
    // faded wall painting
    box(2, 6.6, 0.1, 0xa98d78).translate(-2.7, 4.6, 4.01),
    box(0.9, 4.6, 0.1, 0x7f8f88).translate(-2.7, 5.2, 4.05),
    box(8.3, 1.5, 8.3, 0x4a2a20).translate(0, 23.3, 0),
    faceted(
      turned(
        [
          [0, 24.9],
          [6.3, 24.6],
          [5, 26.6],
          [0.12, 38],
        ],
        SLATE,
        8,
      ),
    ),
    column(0.14, 0.06, 2.6, SLATE, 6).translate(0, 37.8, 0),
    ball(0.34, 39.6),
    bar([0, 39.6, 0], [0, 41.8, 0], 0.05, PAINT.gold),
    box(0.9, 0.4, 0.05, PAINT.gold).translate(0.3, 41, 0),
  ].map((g) => put(g, 3.9, -0.4, 12.5, rad(22)));
  /** Ridge line of the nave. */
  const Z = -11.2;
  const window = () => [
    arched(1.9, 4.6, 0xb5b0a4, 0.14, 0.06).translate(0, -0.2, 0),
    arched(1.5, 4.2, 0x39444c, 0.1, 0.11),
  ];
  const nave = [
    box(35.4, 11, 19.4, WHITE).translate(-3.4, -3, Z),
    prism(
      [
        [14, Z - 9.7],
        [20.3, Z - 4.4],
        [20.3, Z + 4.4],
        [14, Z + 9.7],
      ],
      -3,
      8,
      WHITE,
    ),
    gable(36, 9.2, 21.4, SLATE).translate(-3.9, 7.7, Z),
    tent(
      [
        [14, Z - 10.7],
        [21.3, Z - 4.8],
        [21.3, Z + 4.8],
        [14, Z + 10.7],
      ],
      7.7,
      [14, 16.9, Z],
      SLATE,
    ),
    put(
      slab(
        [
          [-9.6, 7.9],
          [9.6, 7.9],
          [0, 16.2],
        ],
        0.3,
        WHITE,
      ),
      -21.98,
      0,
      Z,
      -Math.PI / 2,
    ),
    // lower porch along the end of the nave
    box(4, 6.5, 18.4, WHITE).translate(-23, -3, Z),
    slab(
      [
        [-25.7, 3.4],
        [-21, 3.4],
        [-21, 7],
      ],
      19.6,
      SLATE,
    ).translate(0, 0, Z + 9.8),
    ...SIDES.flatMap((s) => {
      const ry = s > 0 ? 0 : Math.PI;
      return [
        ...repeat(6, (i) => window().map((g) => put(g, -17.6 + i * 5.7, 2.3, Z + s * 9.7, ry))),
        ...window().map((g) => put(g, 17.15, 2.3, Z + s * 7.05, s > 0 ? 0.87 : Math.PI - 0.87)),
        // roof windows
        ...repeat(4, (i) =>
          box(1.2, 0.12, 1.5, 0x6f7a80)
            .rotateX(s * Math.atan2(9.2, 10.7))
            .translate(-15 + i * 7.6, 12.3, Z + s * 5.35),
        ),
        put(arched(1.2, 2.2, DARK), -25, 0.5, Z + s * 5, -Math.PI / 2),
      ];
    }),
    ...window().map((g) => put(g, 20.3, 2.3, Z, Math.PI / 2)),
    arched(2.2, 3.2, PAINT.darkWood, 0.14, 0.1).translate(-23, -0.3, Z + 9.2),
  ].map((g) => g.translate(0, 0.6, 0));
  return model([...tower, ...nave]);
}

export const LANDMARKS: RouteLandmark[] = [
  {
    name: 'Landenberg mit Schützenhaus',
    e: 2661403,
    n: 1194297,
    facing: 109,
    replaceM: 14,
    clearM: 36,
    lift: 0.3,
    build: landenberg,
  },
  {
    name: 'Pfarrkirche St. Peter und Paul',
    e: 2660929.9,
    n: 1193931,
    facing: 183.5,
    replaceM: 18,
    clearM: 36,
    lift: 0.1,
    build: stPeterPaul,
  },
  {
    name: 'Pfarrkirche St. Laurentius',
    e: 2656447,
    n: 1186994,
    facing: 252,
    replaceM: 22,
    clearM: 36,
    build: stLaurentius,
  },
  {
    name: 'Pfarrkirche Herz Jesu',
    e: 2655002.8,
    n: 1181516.7,
    facing: 13.5,
    replaceM: 30,
    clearM: 24,
    lift: 0.85,
    build: herzJesu,
  },
  {
    name: 'Bahnhof Brünig-Hasliberg',
    e: 2653462.9,
    n: 1178734,
    facing: 336,
    replaceM: 39,
    clearM: 25,
    lift: 0.2,
    build: bruenigStation,
  },
  {
    name: 'Michaelskirche Meiringen',
    e: 2657368,
    n: 1175645,
    facing: 204,
    replaceM: 26.5,
    clearM: 95,
    build: michaelskirche,
  },
];
