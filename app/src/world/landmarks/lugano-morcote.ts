/** Lugano – Melide – Morcote – Barbengo – Gentilino – Lugano. */
import type * as THREE from 'three';
import { bar, box, column, gable, hip, model, PAINT, repeat, slab, turned } from './kit';
import type { RouteLandmark } from './types';

type Geo = THREE.BufferGeometry;
type Point = readonly [number, number];

const TILE = 0x8a5a41;
const VERDIGRIS = 0x7fa596;
const DARK = 0x23211f;
const CYPRESS = 0x3b5a30;

/** Turns a group of parts about the y axis and moves it. */
const put = (parts: Geo[], x: number, y: number, z: number, turn = 0): Geo[] =>
  parts.map((g) => g.rotateY(turn).translate(x, y, z));

/** The same parts on all four sides of a tower; `part` builds them for the side that looks to +z. */
const allSides = (part: () => Geo[]): Geo[] =>
  repeat(4, (i) => part().map((g) => g.rotateY((i * Math.PI) / 2)));

/** Round-arched opening or panel, `h` high in all, its back at z = 0. */
function arch(w: number, h: number, colour: number, depth = 0.12, steps = 8): Geo {
  const r = w / 2;
  const top: Point[] = repeatPoints(steps + 1, (i) => {
    const a = (i / steps) * Math.PI;
    return [r * Math.cos(a), h - r + r * Math.sin(a)];
  });
  return slab([[-r, 0], [r, 0], ...top], depth, colour).translate(0, 0, depth);
}

const repeatPoints = (n: number, f: (i: number) => Point): Point[] =>
  Array.from({ length: n }, (_, i) => f(i));

/** Round plate with its back at z = 0: oculus, clock face. */
const disc = (r: number, colour: number, depth = 0.12, sides = 20): Geo =>
  column(r, r, depth, colour, sides).rotateX(Math.PI / 2);

/** Walls over any outline [x, z] from y0 up to y1. */
const plan = (outline: readonly Point[], y0: number, y1: number, colour: number): Geo =>
  slab(
    outline.map(([x, z]) => [x, -z] as const),
    y1 - y0,
    colour,
  )
    .rotateX(-Math.PI / 2)
    .translate(0, y1, 0);

/** Eight-sided body, `a` from the axis to its flat sides; one side looks to +z. */
const octagon = (a0: number, a1: number, h: number, colour: number): Geo =>
  column(a0 / Math.cos(Math.PI / 8), a1 / Math.cos(Math.PI / 8), h, colour, 8).rotateY(Math.PI / 8);

const clock = (r: number): Geo[] => [
  disc(r, PAINT.white, 0.1, 24),
  ...repeat(12, (i) =>
    box(0.09, r * 0.2, 0.05, DARK)
      .translate(0, r * 0.74, 0.11)
      .rotateZ((i * Math.PI) / 6),
  ),
  box(0.1, r * 0.72, 0.05, DARK).translate(0, 0, 0.16),
  box(0.14, r * 0.5, 0.05, DARK)
    .rotateZ(-1.9)
    .translate(0, 0, 0.16),
];

/** Italian cypress with its foot `y` above the origin of the model. */
const cypress = (x: number, y: number, z: number, h: number, r: number): Geo =>
  turned(
    [
      [0.2, -1.5],
      [0.2, 0.5],
      [r * 0.75, 1],
      [r, h * 0.28],
      [r * 0.86, h * 0.6],
      [r * 0.45, h * 0.86],
      [0, h],
    ],
    CYPRESS,
    8,
  ).translate(x, y, z);

const cross = (y: number, h: number): Geo[] => [
  bar([0, y, 0], [0, y + h, 0], 0.07, DARK),
  box(h * 0.5, 0.1, 0.1, DARK).translate(0, y + h * 0.62, 0),
];

// ---------------------------------------------------------------------------------------------------------------------

/** LAC: museum wing in green stone on red pillars, pointed towards the lake; glazed foyer and theatre behind. */
function lac(): THREE.Mesh {
  const GREEN = 0x5c7168;
  const TONES = [0x4c6058, 0x6c8177, 0x546a5f, 0x77897f];
  const RED = 0x9c4b32;
  const GREY = 0x8f9393;
  /** Slabs of stone in slightly different greens on a wall of w × h that looks to +z, from its lower left corner. */
  const stone = (w: number, h: number, n: number): Geo[] =>
    repeat(n, (i) => {
      const a = (i * 0.618034) % 1;
      const b = (i * 0.754878) % 1;
      const s = 2 + (i % 3);
      return box(s, 0.72, 0.1, TONES[i % 4]!).translate(
        s / 2 + a * (w - s),
        0.1 + Math.floor(b * (h / 0.8 - 0.3)) * 0.8,
        0.01 + (i % 5) * 0.004,
      );
    });
  const wing: Point[] = [
    [-1, 5.8],
    [51.5, 5.8],
    [37, -6.5],
    [-1, -6.5],
  ];
  const tip = Math.atan2(12.3, -14.5);
  const parts: Geo[] = [
    plan(wing, 4.7, 17.4, GREEN),
    plan(wing, 4.5, 4.7, PAINT.white),
    plan(
      [
        [-1, 6],
        [51.9, 6],
        [37.1, -6.7],
        [-1, -6.7],
      ],
      17.4,
      17.7,
      GREY,
    ),
    ...put(stone(52, 12.6, 90), -0.8, 4.75, 5.8),
    ...put(stone(37.5, 12.6, 60), 36.8, 4.75, -6.5, Math.PI),
    // window over the whole pointed end
    ...put(
      [
        box(17.9, 3.3, 0.16, PAINT.white).translate(0, 1.4, 0),
        box(17.5, 2.9, 0.2, 0x3a6f80).translate(0, 1.6, 0.02),
        ...repeat(4, (i) => box(0.08, 2.9, 0.24, PAINT.white).translate(-7 + i * 3.5, 1.6, 0.02)),
        ...stone(18, 6.6, 26).map((g) => g.translate(-9, 5.2, 0)),
      ],
      44.25,
      4.7,
      -0.35,
      tip,
    ),
    // dark louvre on the lake side
    box(5, 2.2, 0.16, 0x1d2624).translate(45, 13.2, 5.9),
    // pillars
    box(8, 7.4, 4.6, RED).translate(38.5, -3, 1.6),
    box(7, 7.4, 4.6, RED).translate(9, -3, 1.6),
    // skylights
    ...repeat(6, (i) => [
      box(3, 1.5, 2, 0x6e7678).translate(6 + i * 5, 17.7, 2.6),
      box(3, 1.5, 2, 0x6e7678).translate(4 + i * 5, 17.7, -2.8),
    ]),
    // theatre and foyer
    plan(
      [
        [-33, 4.9],
        [-1, 4.9],
        [-1, -39.5],
        [0, -79.9],
        [-28, -79.9],
        [-30, -39.9],
      ],
      -2,
      15,
      GREEN,
    ),
    plan(
      [
        [-32, 3.6],
        [-2, 3.6],
        [-2, -79],
        [-27, -79],
        [-29, -39.9],
      ],
      15,
      18.6,
      0x39464c,
    ),
    plan(
      [
        [-33.5, 5.4],
        [0.9, 5.4],
        [0.9, -80.4],
        [-28.5, -80.4],
        [-30.5, -39.9],
      ],
      18.6,
      19.5,
      GREY,
    ),
    box(7, 2.2, 7, GREY).translate(-16, 19.5, -6),
    box(26, 27.5, 19, GREEN).translate(-12.5, -2, -89.5),
    ...put(stone(32, 16.5, 70), -33, -1.9, 4.9),
    ...put(stone(44.5, 16.5, 80), -30, -1.9, -39.9, -1.638),
    ...put(stone(41, 16.5, 50), -0.5, -1.9, -38.6, Math.PI / 2),
    // tall glass front on the square, behind bronze-coloured fins
    box(0.3, 15.4, 31, PAINT.glass).translate(-0.9, -1, -23),
    ...repeat(24, (i) => box(0.9, 15.2, 0.16, 0x5b4c3a).translate(-0.3, -0.9, -8 - i * 1.3)),
    // mullions of the top floor above the road
    ...repeat(13, (i) => box(0.14, 3.6, 0.2, GREY).translate(-31.5 + i * 2.4, 15, 3.7)),
  ];
  return model(put(parts, -11.9, 0, 19.8));
}

/** Parish church of Melide: coral front with pale pilasters, campanile with a copper dome. */
function melide(): THREE.Mesh {
  const CORAL = 0xcc7258;
  const PALE = 0xcac2ac;
  const STONE = 0xb5ac9b;
  const C = -0.8;
  const window = (w: number, h: number): Geo[] => [
    box(w + 0.7, h + 0.7, 0.14, PAINT.white).translate(0, -0.35, 0),
    box(w, h, 0.2, DARK),
  ];
  const wall: Point[] = [
    [-7.9, -2],
    [7.9, -2],
    [7.9, 6.8],
    [3.6, 8.6],
    [3.6, 11.2],
    [0, 13],
    [-3.6, 11.2],
    [-3.6, 8.6],
    [-7.9, 6.8],
  ];
  const tower: Geo[] = [
    box(5, 25.5, 5, PALE).translate(0, -2, 0),
    ...allSides(() => [
      box(1, 22.5, 0.14, PAINT.white).translate(-1.95, 0, 2.5),
      box(1, 22.5, 0.14, PAINT.white).translate(1.95, 0, 2.5),
      box(5.3, 0.35, 0.3, PALE).translate(0, 16.4, 2.55),
      arch(0.8, 2, DARK, 0.16).translate(0, 12.2, 2.5),
      arch(2, 4.2, DARK, 0.16).translate(0, 17.6, 2.5),
    ]),
    box(5.9, 0.5, 5.9, PALE).translate(0, 23, 0),
    box(6.5, 0.45, 6.5, STONE).translate(0, 23.5, 0),
    octagon(2, 2, 2.3, PALE).translate(0, 23.9, 0),
    ...repeat(4, (i) =>
      arch(0.6, 1.3, DARK, 0.1)
        .translate(0, 24.4, 1.98)
        .rotateY((i * Math.PI) / 2),
    ),
    octagon(2.25, 2.25, 0.25, PALE).translate(0, 26.2, 0),
    turned(
      [
        [2.15, 26.4],
        [2, 27.3],
        [1.5, 28.2],
        [0.7, 28.9],
        [0.15, 29.2],
        [0.28, 29.5],
        [0, 29.8],
      ],
      VERDIGRIS,
      16,
    ),
    ...cross(29.7, 1.8),
  ];
  return model([
    // front, nave, aisles, apse
    slab(wall, 0.8, CORAL).translate(C, 0, 14),
    box(7, 13, 24, PALE).translate(C, -2, 1.5),
    box(15.4, 8.6, 15.6, PALE).translate(C, -2, 5.6),
    gable(24.4, 1.9, 7.6, TILE)
      .rotateY(Math.PI / 2)
      .translate(C, 11, 1.2),
    ...[-1, 1].map((s) =>
      slab(
        [
          [3.4, 8.5],
          [8, 6.6],
          [8, 6.85],
          [3.4, 8.8],
        ],
        15.8,
        TILE,
      )
        .rotateY(s > 0 ? 0 : Math.PI)
        .translate(C, 0, s > 0 ? 13.3 : -2.5),
    ),
    column(3.5, 3.5, 12, PALE, 14).translate(C, -2, -11),
    column(3.9, 0, 1.9, TILE, 14).translate(C, 10, -11),
    // pale pilasters and cornices of the front
    ...[-7.25, 7.25].map((x) => box(1.3, 8.6, 0.16, PALE).translate(C + x, -1.5, 14)),
    ...[-2.95, 2.95].map((x) => box(1.3, 12.6, 0.16, PALE).translate(C + x, -1.5, 14)),
    ...[-1, 1].flatMap((s) => [
      bar([C + s * 4, 11.3, 14], [C, 13.25, 14], 0.3, PALE, 4),
      bar([C + s * 8.2, 7, 14], [C + s * 3.7, 8.9, 14], 0.26, PALE, 4),
    ]),
    box(16, 0.9, 0.24, PAINT.granite).translate(C, -0.4, 14),
    // windows
    ...put(window(1.5, 1.5), C, 8.7, 14),
    ...put(window(1.3, 2), C - 5.4, 4, 14),
    ...put(window(1.3, 2), C + 5.4, 4, 14),
    // portal: door, painting, two columns and a round pediment
    box(3.6, 6.4, 0.2, STONE).translate(C, -0.4, 14),
    box(1.9, 3.7, 0.3, 0x5a2a1c).translate(C, 0, 14),
    box(2.2, 1.7, 0.3, 0x86aeb8).translate(C, 4.1, 14),
    ...[-1.45, 1.45].flatMap((x) => [
      box(0.8, 1.5, 0.9, STONE).translate(C + x, -0.2, 14.3),
      column(0.27, 0.23, 4.3, PAINT.white, 10).translate(C + x, 1.3, 14.4),
      box(0.75, 0.4, 0.75, STONE).translate(C + x, 5.6, 14.4),
    ]),
    box(4.1, 0.4, 1, STONE).translate(C, 6, 14.3),
    arch(4.1, 2.05, STONE, 0.9).scale(1, 0.55, 1).translate(C, 6.4, 13.9),
    arch(3, 1.5, CORAL, 0.1).scale(1, 0.5, 1).translate(C, 6.42, 14.8),
    // windows along the nave
    ...[-1, 1].flatMap((s) =>
      repeat(3, (i) => box(0.2, 1.8, 1.1, DARK).translate(C + s * 7.68, 3.6, 2 + i * 4)),
    ),
    ...put(tower, -4.45, 0, -5),
  ]);
}

/** Torre del Capitano: narrow medieval tower in rough stone between the plastered houses on the quay. */
function torreDelCapitano(): THREE.Mesh {
  const STONE = 0x93826a;
  const TONES = [0x85755d, 0xa08e73, 0x7c7263, 0xa67f5c];
  const SHUTTER = 0x5f7a66;
  const house = (w: number, h: number, colour: number, axes: number[], side: number): Geo[] => [
    box(w, h + 2, 8, colour).translate(0, -2, 0),
    box(w, 0.35, 9.2, PAINT.darkWood).translate(0, h, 0.3),
    gable(w, 1.7, 9.4, TILE).translate(0, h + 0.35, 0.3),
    box(w, 0.25, 0.2, PAINT.white).translate(0, 4.3, 4),
    ...axes.flatMap((x) => [
      arch(2.3, 3.5, PAINT.white, 0.12).translate(x, -0.2, 4),
      arch(1.8, 3.2, DARK, 0.18).translate(x, -0.2, 4),
      ...[5.2, 8.4, 11.4].flatMap((y) => [
        box(1, 1.9, 0.16, PAINT.glass).translate(x, y, 4),
        box(0.08, 1.9, 0.2, PAINT.white).translate(x, y, 4),
        box(0.55, 1.95, 0.2, SHUTTER).translate(x - 0.8, y, 4),
        box(0.55, 1.95, 0.2, SHUTTER).translate(x + 0.8, y, 4),
        box(1.1, 0.7, 0.08, DARK).translate(x, y, 4.16),
      ]),
    ]),
    // outer side wall
    ...[5.2, 8.4, 11.4].flatMap((y) =>
      [-2, 1.6].flatMap((z) => [
        box(0.16, 1.9, 1, PAINT.glass).translate((side * w) / 2, y, z),
        box(0.2, 1.95, 0.55, SHUTTER).translate((side * w) / 2, y, z - 0.8),
        box(0.2, 1.95, 0.55, SHUTTER).translate((side * w) / 2, y, z + 0.8),
      ]),
    ),
    // balcony on the first floor
    box(2.6, 0.2, 1, PAINT.limestone).translate(axes[0]!, 5.1, 4.5),
    box(2.6, 0.9, 0.06, DARK).translate(axes[0]!, 5.3, 4.95),
  ];
  const pointed = (w: number, h: number, colour: number, depth: number): Geo =>
    slab(
      [
        [-w / 2, 0],
        [w / 2, 0],
        [w / 2, h - w * 0.75],
        [w * 0.36, h - w * 0.34],
        [0, h],
        [-w * 0.36, h - w * 0.34],
        [-w / 2, h - w * 0.75],
      ],
      depth,
      colour,
    ).translate(0, 0, depth);
  return model([
    box(5.1, 15.4, 8, STONE).translate(0, -2, 0),
    // rough stones
    ...repeat(110, (i) => {
      const w = 0.5 + (i % 4) * 0.16;
      return box(w, 0.34, 0.1, TONES[i % 4]!).translate(
        -2.5 + w / 2 + ((i * 0.618034) % 1) * (5 - w),
        Math.floor(((i * 0.754878) % 1) * 32) * 0.41,
        3.99 + (i % 5) * 0.006,
      );
    }),
    // low roof sloping to the lake
    box(5.1, 0.3, 9.2, PAINT.darkWood).rotateX(0.14).translate(0, 13.55, 0.4),
    box(5.1, 0.18, 9.4, TILE).rotateX(0.14).translate(0, 13.9, 0.4),
    box(1.3, 0.4, 0.14, DARK).translate(0.4, 12.5, 4),
    // door in a pointed arch of pale stones
    pointed(2.5, 4.9, 0xc4b79c, 0.16).translate(-0.75, 0, 4),
    pointed(1.5, 4.1, DARK, 0.22).translate(-0.75, 0.2, 4),
    box(1.9, 0.25, 0.7, PAINT.granite).translate(-0.75, 0, 4.4),
    // remains of the frescoes with the striped coat of arms, and the empty panel
    box(3, 3, 0.16, 0xc9a78f).translate(-0.8, 5.6, 4),
    box(1.5, 1.6, 0.2, PAINT.white).translate(-0.8, 6.2, 4),
    ...repeat(3, (i) =>
      box(1.35, 0.24, 0.24, 0xa84a34)
        .rotateZ(0.5)
        .translate(-0.8, 6.55 + i * 0.42, 4),
    ),
    box(1.9, 1.9, 0.18, 0xb9ae97).translate(1.3, 5.7, 4),
    box(1.5, 1.5, 0.22, 0x9c8d78).translate(1.3, 5.9, 4),
    // gothic window with two lights under a brick arch
    arch(2.5, 2.9, 0xa5623f, 0.16).translate(0.35, 8.9, 4),
    arch(1.9, 2.5, 0xbcb099, 0.2).translate(0.35, 8.9, 4),
    arch(0.72, 1.9, DARK, 0.24).translate(-0.08, 8.9, 4),
    arch(0.72, 1.9, DARK, 0.24).translate(0.78, 8.9, 4),
    box(2.7, 0.2, 0.4, PAINT.granite).translate(0.35, 8.7, 4.1),
    ...put(house(6.8, 15, 0xd8b98a, [1.7, -1.7], -1), -5.97, 0, -0.1),
    ...put(house(6.8, 14.4, 0xdcc19a, [-1.7, 1.7], 1), 5.97, 0, -0.1),
  ]);
}

/** Santa Maria del Sasso: campanile with octagon and copper dome beside the church, high above the lake. */
function santaMariaDelSasso(): THREE.Mesh {
  const STONE = 0x9c8d76;
  const PALE = 0xbdb19a;
  const WALL = 0xcdb894;
  const TONES = [0x8b7c66, 0xaa9a80, 0x94826b, 0xa78a6a];
  const tower: Geo[] = [
    box(6.7, 14, 6.7, STONE).translate(0, -5.5, 0),
    box(7, 0.3, 7, PALE).translate(0, 8.4, 0),
    box(5.9, 19.2, 5.9, STONE).translate(0, 8.4, 0),
    ...allSides(() => [
      ...repeat(36, (i) =>
        box(0.5 + (i % 3) * 0.2, 0.34, 0.08, TONES[i % 4]!).translate(
          -2.5 + ((i * 0.618034) % 1) * 5,
          8.9 + Math.floor(((i * 0.754878) % 1) * 44) * 0.42,
          2.95,
        ),
      ),
      // corner strips and string courses
      box(0.9, 18.6, 0.24, STONE).translate(-2.57, 8.7, 2.97),
      box(0.9, 18.6, 0.24, STONE).translate(2.57, 8.7, 2.97),
      box(6.4, 0.28, 0.36, PALE).translate(0, 15.2, 3.02),
      box(6.4, 0.28, 0.36, PALE).translate(0, 21.9, 3.02),
      // small arches under the cornices
      ...repeat(5, (i) => [
        arch(0.72, 0.62, PALE, 0.2, 4).translate(-1.7 + i * 0.85, 26.15, 2.95),
        arch(0.44, 0.45, STONE, 0.26, 4).translate(-1.7 + i * 0.85, 26.15, 2.95),
        arch(0.72, 0.62, PALE, 0.2, 4).translate(-1.7 + i * 0.85, 20.95, 2.95),
        arch(0.44, 0.45, STONE, 0.26, 4).translate(-1.7 + i * 0.85, 20.95, 2.95),
      ]),
      // belfry with three lights
      box(3.6, 0.25, 0.3, PALE).translate(0, 25.7, 2.97),
      ...repeat(3, (i) => arch(1, 3.2, DARK, 0.16).translate(-1.15 + i * 1.15, 22.3, 2.95)),
      ...repeat(2, (i) => column(0.14, 0.14, 2.7, PALE, 8).translate(-0.58 + i * 1.15, 22.3, 3.12)),
      // three round openings and a window
      ...repeat(3, (i) => [
        disc(0.5, PALE, 0.2, 14).translate(-1.2 + i * 1.2, 19.8, 2.95),
        disc(0.34, DARK, 0.26, 14).translate(-1.2 + i * 1.2, 19.8, 2.95),
      ]),
      box(1.2, 2.8, 0.18, PALE).translate(0, 15.5, 2.95),
      arch(0.75, 2, DARK, 0.24).translate(0, 15.9, 2.95),
    ]),
    box(6.7, 0.4, 6.7, PALE).translate(0, 27.3, 0),
    ...allSides(() => repeat(9, (i) => box(0.3, 0.4, 0.4, STONE).translate(-3 + i * 0.75, 27.25, 3.4))),
    box(7.5, 0.35, 7.5, 0x5d5348).translate(0, 27.7, 0),
    // octagon
    octagon(2.55, 2.55, 6, PALE).translate(0, 28, 0),
    ...repeat(8, (i) =>
      [
        arch(1.7, 5, STONE, 0.1).translate(0, 28.3, 2.53),
        arch(0.75, 2.4, DARK, 0.2).translate(0, 28.8, 2.53),
        disc(0.42, DARK, 0.2, 12).translate(0, 32.3, 2.53),
        column(0.2, 0.2, 5, PAINT.white, 6)
          .translate(0, 28.2, 2.74)
          .rotateY(Math.PI / 8),
      ].map((g) => g.rotateY((i * Math.PI) / 4)),
    ),
    octagon(2.8, 3.1, 0.4, PALE).translate(0, 33.7, 0),
    octagon(3.45, 3.35, 0.3, 0x5d5348).translate(0, 34.1, 0),
    octagon(2.2, 2.2, 1.6, PALE).translate(0, 34.4, 0),
    ...repeat(8, (i) =>
      arch(0.5, 1, DARK, 0.1)
        .translate(0, 34.7, 2.18)
        .rotateY((i * Math.PI) / 4),
    ),
    turned(
      [
        [2.35, 35.95],
        [2.3, 36.3],
        [2, 37.2],
        [1.35, 37.9],
        [0.65, 38.2],
      ],
      VERDIGRIS,
      16,
    ),
    // lantern
    column(0.5, 0.5, 1.3, DARK, 8).translate(0, 38.1, 0),
    ...repeat(8, (i) => {
      const a = (i * Math.PI) / 4;
      return column(0.09, 0.09, 1.3, PAINT.white, 5).translate(0.58 * Math.cos(a), 38.1, 0.58 * Math.sin(a));
    }),
    turned(
      [
        [0.85, 39.4],
        [0.75, 39.7],
        [0.3, 40.2],
        [0.1, 40.5],
        [0.3, 40.75],
        [0.25, 41],
        [0, 41.1],
      ],
      VERDIGRIS,
      12,
    ),
    bar([0, 41, 0], [0, 43, 0], 0.06, DARK),
    box(1.1, 0.3, 0.06, DARK).translate(0.1, 41.9, 0),
  ];
  const wall: Point[] = [
    [-9.8, -14],
    [3.6, -14],
    [3.6, 15.2],
    [-4.7, 19.7],
    [-9.8, 17],
  ];
  const roof: Point[] = [
    [-10.4, 16.75],
    [-4.7, 19.75],
    [4.3, 14.9],
    [4.3, 15.25],
    [-4.7, 20.15],
    [-10.4, 17.1],
  ];
  const sunk = (w: number, h: number): Geo[] => [
    arch(w + 0.6, h + 0.3, PAINT.white, 0.1),
    arch(w, h, PAINT.glass, 0.16),
  ];
  return model([
    // nave with its aisle, choir towards the lake
    slab(wall, 20.5, WALL).translate(0, 0, 8.7),
    slab(roof, 21.5, TILE).translate(0, 0, 9.1),
    plan(
      [
        [-5, 8.5],
        [3.6, 8.5],
        [3.6, 15.6],
        [1.6, 17.7],
        [-3, 17.7],
        [-5, 15.7],
      ],
      -18,
      15,
      WALL,
    ),
    hip(9.6, 3.6, 12, 2, TILE)
      .rotateY(Math.PI / 2)
      .translate(-0.7, 15, 12.2),
    // chapels on the side of the castle hill
    box(10.2, 29, 16.8, WALL).translate(8.6, -15, 0.6),
    hip(11.2, 3.2, 17.8, 1, TILE).translate(8.6, 14, 0.6),
    box(6.8, 28, 8.3, WALL).translate(7, -17, 13.2),
    hip(7.6, 2.4, 9.1, 0, TILE).translate(7, 11, 13.2),
    // low buildings on the terrace
    box(6, 17, 7.7, WALL).translate(-13, -10, 4.9),
    hip(6.8, 1.9, 8.5, 1, TILE).translate(-13, 7, 4.9),
    box(6, 22, 6.2, WALL).translate(-8, -14, 11.7),
    hip(6.8, 2, 7, 0, TILE).translate(-8, 8, 11.7),
    // string courses and corner strips towards the lake
    box(8.8, 0.3, 0.3, PAINT.white).translate(-0.7, 14.5, 15.6),
    box(4.8, 0.35, 0.3, PAINT.white).translate(-0.7, 14.6, 17.75),
    box(7.1, 0.35, 0.3, PAINT.white).translate(7, 10.6, 17.35),
    box(7.1, 0.3, 0.3, PAINT.white).translate(7, 4, 17.35),
    ...[3.95, 10.05].map((x) => box(0.7, 12, 0.16, PAINT.white).translate(x, -1.3, 17.35)),
    ...[-2.6, 1.2].map((x) => box(0.6, 16, 0.16, PAINT.white).translate(x, -1.3, 17.7)),
    box(0.3, 0.35, 16.9, PAINT.white).translate(13.7, 13.6, 0.6),
    // high foundation in rough stone with two arches
    plan(
      [
        [-11.4, 8],
        [10.8, 8],
        [10.8, 17.7],
        [1.7, 18.1],
        [-3.1, 18.1],
        [-11.4, 15.2],
      ],
      -20,
      -1.5,
      STONE,
    ),
    ...[-0.7, 6.4].flatMap((x) => [
      arch(3.4, 6.4, PALE, 0.5).translate(x, -9, 17.7),
      arch(2.6, 5.9, DARK, 0.6).translate(x, -9, 17.7),
    ]),
    // windows
    ...[3, 6.5].map((z) => box(0.16, 1.5, 1, PAINT.glass).translate(-16, 3.5, z)),
    ...[2, 5].map((y) => box(1, 1.5, 0.16, PAINT.glass).translate(-8, y, 14.8)),
    box(0.16, 1.5, 1, PAINT.glass).translate(-11, 5, 11.7),
    ...put(sunk(1.3, 3.4), -0.7, 7, 17.7),
    ...put(sunk(1, 2.2), 7, 5, 17.35),
    ...put(sunk(1, 2.2), 4.9, 0.6, 17.35),
    ...put(sunk(1, 2.2), 9, 0.6, 17.35),
    ...[-4, 0, 4].flatMap((z) => put(sunk(1.1, 2.6), 13.7, 8, z + 0.6, Math.PI / 2)),
    ...[-8, -3, 2].flatMap((z) => put(sunk(1.1, 2.6), -9.8, 11, z, -Math.PI / 2)),
    ...put(tower, 5.6, 4.5, -16, -0.353),
    // cypresses around it
    cypress(13, -1.9, -9, 15, 1.2),
    cypress(15.5, -4, -14, 17, 1.3),
    cypress(-1.5, 11, -23, 13, 1.1),
    cypress(-13, -7.2, 13, 13, 1.1),
    cypress(-15.5, -11.5, 16, 12, 1),
    cypress(13.5, -14.5, 14, 12, 1),
  ]);
}

/** Sant'Ambrogio above Barbengo: campanile on its own knoll, church and priest's house below. */
function santAmbrogio(): THREE.Mesh {
  const STONE = 0x7f7a71;
  const PLASTER = 0xd3c4a4;
  const BRICK = 0xa9543a;
  const TONES = [0x6f6b64, 0x8e887c, 0x77705f, 0x989082];
  const tower: Geo[] = [
    box(5.3, 9, 5.3, 0x8b857a).translate(0, -5, 0),
    box(4.7, 17, 4.7, STONE).translate(0, -2, 0),
    ...allSides(() => [
      ...repeat(40, (i) =>
        box(0.5 + (i % 3) * 0.2, 0.3, 0.1, TONES[i % 4]!).translate(
          -1.9 + ((i * 0.618034) % 1) * 3.8,
          4.1 + Math.floor(((i * 0.754878) % 1) * 26) * 0.38,
          2.33,
        ),
      ),
      // twin window, arched window with its round light
      box(1.9, 1.9, 0.14, PLASTER).translate(0, 5.4, 2.35),
      ...[-0.42, 0.42].map((x) => box(0.5, 1.3, 0.2, DARK).translate(x, 5.7, 2.35)),
      arch(2.7, 4, BRICK, 0.14).translate(0, 8.1, 2.35),
      arch(2.1, 3.7, PLASTER, 0.18).translate(0, 8.1, 2.35),
      ...[-0.42, 0.42].map((x) => arch(0.55, 1.7, DARK, 0.24).translate(x, 8.3, 2.35)),
      disc(0.36, DARK, 0.24, 12).translate(0, 10.95, 2.35),
      // clock
      box(2.9, 2.8, 0.14, PLASTER).translate(0, 12.1, 2.35),
      ...put(clock(1.25), 0, 13.5, 2.5),
      // belfry
      box(2, 3.3, 0.16, DARK).translate(0, 15.9, 2.35),
      box(2.3, 0.3, 0.3, PAINT.darkWood).translate(0, 19.1, 2.35),
      ...repeat(5, (i) => box(0.24, 0.5, 0.14, DARK).translate(-1.2 + i * 0.6, 19.95, 2.35)),
      column(0.55, 0.3, 0.9, 0x5e5330, 10).translate(0, 17, 2.1),
    ]),
    box(5.2, 0.4, 5.2, BRICK).translate(0, 15, 0),
    box(4.7, 5.4, 4.7, PLASTER).translate(0, 15.4, 0),
    box(5, 0.2, 5, BRICK).translate(0, 19.6, 0),
    box(5.2, 0.4, 5.2, BRICK).translate(0, 20.7, 0),
    box(5.7, 0.4, 5.7, 0xb8694a).translate(0, 21.1, 0),
    hip(6.3, 1.3, 6.3, 0, TILE).translate(0, 21.5, 0),
    ...cross(22.6, 1.6),
  ];
  const church: Geo[] = [
    box(12.4, 15, 12.9, PAINT.white).translate(-11, -5, -14.05),
    gable(13.9, 2.7, 13.6, TILE)
      .rotateY(Math.PI / 2)
      .translate(-11, 10, -14.05),
    slab(
      [
        [-6.2, 9.9],
        [6.2, 9.9],
        [0, 12.35],
      ],
      12.9,
      PAINT.white,
    ).translate(-11, 0, -7.58),
    box(10.3, 13.5, 15.7, PAINT.white).translate(-14.35, -5, -21.35),
    hip(11.3, 2.4, 16.7, 1, TILE).translate(-14.35, 8.5, -21.35),
    box(3, 15, 3.4, PAINT.white).translate(-9, 0, -21.5),
    hip(3.9, 1.1, 4.3, 0, TILE).translate(-9, 15, -21.5),
    // portal and window of the front
    box(2.9, 4.6, 0.2, PAINT.granite).translate(-9.6, 0, -7.6),
    box(1.9, 3.5, 0.3, PAINT.darkWood).translate(-9.6, 0, -7.6),
    gable(3.4, 0.9, 0.7, PAINT.granite).translate(-9.6, 4.6, -7.6),
    box(1.3, 2, 0.16, DARK).translate(-10, 7, -7.6),
    ...repeat(3, (i) => box(0.16, 2, 1.2, DARK).translate(-4.8, 5.5, -10.5 - i * 3.6)),
    ...repeat(3, (i) => box(0.16, 2, 1.2, DARK).translate(-19.5, 4.5, -16.5 - i * 4.6)),
  ];
  const house: Geo[] = [
    box(10.8, 12.5, 13.6, 0xd6ae91).translate(0, -4, 0),
    gable(15, 2.6, 12.2, TILE)
      .rotateY(Math.PI / 2)
      .translate(0, 8.5, 0),
    ...[1.6, 4.8].flatMap((y) => [
      ...[-3.4, 0, 3.4].map((x) => box(1, 1.6, 0.16, PAINT.glass).translate(x, y, 6.8)),
      ...[-5, -1.6, 1.7, 5].flatMap((z) =>
        [-5.4, 5.4].map((x) => box(0.16, 1.6, 1, PAINT.glass).translate(x, y, z)),
      ),
    ]),
  ];
  return model([
    ...put(tower, 16.1, 8.3, 9, 0.49),
    ...put(church, 0, -4.6, 0, 0.424),
    ...put(house, -6.4, -3, 4),
  ]);
}

/** Sant'Abbondio in Gentilino: white front, detached campanile and the two rows of cypresses. */
function santAbbondio(): THREE.Mesh {
  const PLASTER = 0xcfc4ab;
  const QUOIN = 0xa79d8a;
  const WALL = 0xdcd5c4;
  const tower: Geo[] = [
    box(6.6, 4.3, 6.6, PAINT.granite).translate(0, -3, 0),
    box(5.5, 29.5, 5.5, PLASTER).translate(0, -2, 0),
    ...allSides(() => [
      box(0.9, 26.2, 0.2, QUOIN).translate(-2.45, 1, 2.75),
      box(0.9, 26.2, 0.2, QUOIN).translate(2.45, 1, 2.75),
      box(0.35, 1.5, 0.12, DARK).translate(0, 6, 2.75),
      box(0.35, 1.5, 0.12, DARK).translate(0, 12, 2.75),
      box(6.1, 0.3, 0.4, QUOIN).translate(0, 17.5, 2.8),
      // clock between two mouldings
      box(3.5, 3.5, 0.1, WALL).translate(0, 18, 2.75),
      ...put(clock(1.5), 0, 19.75, 2.85),
      box(6.5, 0.45, 0.6, QUOIN).translate(0, 21.5, 2.85),
      // belfry
      arch(2.7, 4.1, QUOIN, 0.14).translate(0, 22.3, 2.75),
      arch(1.9, 3.6, DARK, 0.2).translate(0, 22.3, 2.75),
      column(0.6, 0.32, 1, 0x5e5330, 10).translate(0, 23, 2.7),
      box(2.6, 0.7, 0.24, QUOIN).translate(0, 22, 2.75),
    ]),
    box(6.3, 0.5, 6.3, QUOIN).translate(0, 27, 0),
    box(7, 0.4, 7, WALL).translate(0, 27.5, 0),
    // small urns on the corners, drum, dome and its slender top
    ...allSides(() => [
      turned(
        [
          [0.3, 27.9],
          [0.14, 28.2],
          [0.34, 28.7],
          [0, 29.5],
        ],
        QUOIN,
        8,
      ).translate(2.9, 0, 2.9),
      disc(0.35, DARK, 0.16, 12).translate(0, 29, 2.35),
    ]),
    octagon(2.4, 2.4, 2, WALL).translate(0, 27.9, 0),
    octagon(2.65, 2.65, 0.25, QUOIN).translate(0, 29.9, 0),
    turned(
      [
        [2.5, 30.1],
        [2.35, 30.9],
        [1.9, 31.8],
        [1.1, 32.4],
        [0.5, 32.7],
        [0.42, 33.3],
        [0.75, 33.7],
        [0.6, 34.2],
        [0.2, 34.8],
        [0.12, 35.4],
        [0, 35.5],
      ],
      0x9db5a8,
      16,
    ),
    ...cross(35.4, 1.5),
  ];
  // curved screen of the front, rising from the aisles to a gable
  const curve: Point[] = repeatPoints(6, (i) => {
    const a = (i / 5) * (Math.PI / 2);
    return [4 + 3 * (1 - Math.sin(a)), 8.2 + 3.2 * (1 - Math.cos(a))];
  });
  const front: Point[] = [
    [-7, -2],
    [7, -2],
    ...curve,
    [4, 12.6],
    [0, 14.6],
    [-4, 12.6],
    ...curve.map(([x, y]) => [-x, y] as const).reverse(),
  ];
  // avenue to the west and drive to the north: [x, foot, z]
  const avenue: [number, number, number][] = [
    [5.1, -0.2, 79.4],
    [4, -0.4, 72.3],
    [3.3, -0.3, 65.3],
    [2.8, -0.4, 57.4],
    [1.5, -1.2, 50.4],
    [0.4, -1.5, 42.5],
    [0.9, -1.2, 34.6],
    [0.2, -0.4, 27],
    [-2.3, -0.1, 18],
    [9.9, -0.1, 78.9],
    [9.2, 0, 71.5],
    [8, 0, 64.6],
    [7.1, -0.3, 57],
    [5.6, -1.2, 49.8],
    [5.7, -1.4, 42.3],
    [5.3, -0.9, 34.5],
    [-75.1, -6.2, 8.6],
    [-68.9, -5.8, 7.6],
    [-62.5, -5.1, 7.1],
    [-54.7, -4.8, 5.3],
    [-46.9, -5, 3.4],
    [-38.7, -4.6, 4],
    [-33.4, -3.3, 2.7],
    [-29.2, -2.3, 2.8],
    [-26.2, -1.8, 2.7],
  ];
  const C = -2.4;
  return model([
    slab(front, 1, WALL).translate(C, 0, 0.2),
    box(5.6, 10.2, 1, WALL).translate(-11.9, -2, -0.3),
    box(5.9, 0.4, 1.2, QUOIN).translate(-11.9, 8, -0.3),
    box(16, 11, 23, PLASTER).translate(-6.6, -2, -12.5),
    gable(23.6, 2.8, 17.2, TILE)
      .rotateY(Math.PI / 2)
      .translate(-6.6, 9, -12.9),
    box(3.2, 7.2, 17.6, PLASTER).translate(3, -2, -9.7),
    slab(
      [
        [1.3, 6.5],
        [5.2, 5],
        [5.2, 5.3],
        [1.3, 6.8],
      ],
      18,
      TILE,
    ).translate(0, 0, -0.9),
    // pilasters, cornices and gable of the front
    ...[-6.3, -3.4, 3.4, 6.3].map((x) => box(0.9, 7.7, 0.24, QUOIN).translate(C + x, 0, 0.2)),
    ...[-3.4, 3.4].map((x) => box(0.9, 3.2, 0.24, QUOIN).translate(C + x, 8.6, 0.2)),
    box(14.4, 0.6, 0.6, QUOIN).translate(C, 7.8, 0.2),
    box(8.6, 0.5, 0.6, QUOIN).translate(C, 12, 0.2),
    ...[-1, 1].map((s) => bar([C + s * 4.3, 12.7, 0.1], [C, 14.8, 0.1], 0.3, QUOIN, 4)),
    box(14.2, 1, 0.3, PAINT.granite).translate(C, -0.4, 0.2),
    // porch, windows
    box(4, 4.4, 1.8, PLASTER).translate(-11.8, -0.3, 1),
    arch(1.6, 3, DARK, 0.1).translate(-11.8, 0, 1.9),
    gable(2.4, 1.1, 4.8, TILE)
      .rotateY(Math.PI / 2)
      .translate(-11.8, 4.1, 1),
    box(2.9, 4.9, 0.24, QUOIN).translate(C, 0, 0.2),
    box(1.9, 3.8, 0.34, PAINT.darkWood).translate(C, 0, 0.2),
    gable(3.4, 0.8, 0.7, QUOIN).translate(C, 4.9, 0.2),
    arch(1.7, 2.4, PAINT.glass, 0.12).translate(C, 8.9, 0.2),
    ...[-4.85, 4.85].map((x) => arch(1.1, 2.4, QUOIN, 0.12).translate(C + x, 3, 0.2)),
    ...repeat(4, (i) => [
      box(0.16, 1.5, 1, PAINT.glass).translate(1.4, 7, -3 - i * 5),
      box(0.16, 1.6, 0.8, PAINT.glass).translate(4.6, 2.6, -3 - i * 4.4),
      box(0.16, 1.5, 1.2, PAINT.glass).translate(-14.6, 5.6, -4.5 - i * 5),
    ]),
    // ossuary and priest's house
    ...put(
      [
        box(4.4, 7, 4.4, WALL).translate(0, -2, 0),
        ...allSides(() => [
          box(0.6, 5, 0.16, QUOIN).translate(-1.9, 0, 2.2),
          box(0.6, 5, 0.16, QUOIN).translate(1.9, 0, 2.2),
          arch(1.5, 3.2, DARK, 0.1).translate(0, 0.6, 2.2),
        ]),
        hip(5.4, 1.4, 5.4, 0, TILE).translate(0, 5, 0),
      ],
      -11.7,
      -0.2,
      14.6,
      0.13,
    ),
    ...put(
      [
        box(16.4, 12, 10, 0xd9cdb0).translate(0, -4, 0),
        gable(18, 2.6, 12, TILE).translate(0, 8, 0),
        ...[1.5, 5.3].flatMap((y) =>
          [-6, -2, 2, 6].flatMap((x) =>
            [-5, 5].map((z) => box(1, 1.5, 0.16, PAINT.glass).translate(x, y, z)),
          ),
        ),
        box(0.16, 1.5, 0.9, PAINT.glass).translate(8.2, 5.3, 0),
      ],
      18.9,
      -0.5,
      -3.4,
      -0.725,
    ),
    ...put(tower, 5.9, 0, 6.1, 0.08),
    ...avenue.map(([x, y, z], i) =>
      cypress(x, y, z, 13 + ((i * 7) % 5) * 1.1 + (i === 8 ? 2 : 0), i === 8 ? 1.7 : 0.85 + (i % 3) * 0.1),
    ),
  ]);
}

export const LANDMARKS: RouteLandmark[] = [
  {
    name: 'LAC Lugano Arte e Cultura',
    e: 2716975,
    n: 1095312,
    facing: 166.7,
    clearM: 33,
    build: lac,
  },
  {
    name: 'Chiesa dei Santi Quirico e Giulitta',
    e: 2717109,
    n: 1090357,
    facing: 260.2,
    replaceM: 13,
    clearM: 22,
    build: melide,
  },
  {
    name: 'Torre del Capitano',
    e: 2714742.4,
    n: 1086826.2,
    facing: 147.3,
    clearM: 6,
    build: torreDelCapitano,
  },
  {
    name: 'Santa Maria del Sasso',
    e: 2714466,
    n: 1086797,
    facing: 196,
    replaceM: 18,
    clearM: 45,
    build: santaMariaDelSasso,
  },
  {
    name: "Sant'Ambrogio, Barbengo",
    e: 2714359,
    n: 1090716,
    facing: 270,
    replaceM: 27,
    clearM: 34,
    build: santAmbrogio,
  },
  {
    name: "Sant'Abbondio",
    e: 2715386,
    n: 1094082,
    facing: 292.7,
    replaceM: 24,
    clearM: 71,
    build: santAbbondio,
  },
];
