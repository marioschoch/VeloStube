/** Zürich, city circuit of the 2024 Road World Championships. Sizes and heights from the surface model of swisstopo. */
import * as THREE from 'three';
import { bar, box, column, gable, hip, model, paint, PAINT, repeat, slab, turned } from './kit';
import type { RouteLandmark } from './types';

type Geo = THREE.BufferGeometry;
type Colour = THREE.ColorRepresentation;
type P3 = readonly [number, number, number];

const DARK = 0x252b30;
const ROOF = 0x6f5442;
const WARM = 0xb0a382;
const GREY = 0xa9a28c;
const CREAM = 0xddd7c6;

const move = (parts: Geo[], x: number, y: number, z: number): Geo[] => parts.map((g) => g.translate(x, y, z));
const turn = (parts: Geo[], rad: number): Geo[] => parts.map((g) => g.rotateY(rad));
/** The same parts on all four sides of a square tower. */
const four = (part: () => Geo[]): Geo[] => [0, 1, 2, 3].flatMap((i) => turn(part(), (i * Math.PI) / 2));

/** Surface through rings with equally many points, flat shaded. */
function skin(rings: readonly (readonly P3[])[], colour: Colour): Geo {
  const v: number[] = [];
  for (let r = 0; r + 1 < rings.length; r++) {
    const [a, b] = [rings[r]!, rings[r + 1]!];
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      v.push(...a[i]!, ...a[j]!, ...b[j]!, ...a[i]!, ...b[j]!, ...b[i]!);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  return paint(g, colour);
}

/** Rectangular body from [half width, half depth, height] rings: curved roofs and spires. */
const loft = (rings: readonly P3[], colour: Colour): Geo =>
  skin(
    rings.map(([w, d, y]): P3[] => [
      [-w, y, d],
      [w, y, d],
      [w, y, -d],
      [-w, y, -d],
    ]),
    colour,
  );

/** Round or pointed arch standing on y = 0: a thin face at z = `z`, a few cm in front of its wall. */
function arch(w: number, h: number, colour: Colour, z: number, pointed = false): Geo {
  const r = w / 2;
  const top: [number, number][] = pointed
    ? [0, 0.35, 0.7, 1].map((t) => [r * (1 - t * t), h - w * 0.9 * (1 - t) ** 0.8])
    : [0, 1, 2, 3].map((i) => [r * Math.cos((i * Math.PI) / 6), h - r + r * Math.sin((i * Math.PI) / 6)]);
  if (!pointed) top.push([0, h]);
  const left = top.slice(0, -1).reverse();
  const outline = [[-r, 0], [r, 0], ...top, ...left.map(([x, y]) => [-x, y])] as [number, number][];
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  return paint(new THREE.ShapeGeometry(shape), colour).translate(0, 0, z);
}

/** Window in a lighter stone frame, `z` = wall. */
const win = (
  w: number,
  h: number,
  frame: Colour,
  z: number,
  pointed = false,
  glass: Colour = DARK,
): Geo[] => [
  arch(w + 0.5, h + 0.45, frame, z + 0.07, pointed).translate(0, -0.2, 0),
  arch(w, h, glass, z + 0.13, pointed),
];

/** Tower clock looking to +z: dark ring with twelve marks, hands at ten past ten. */
function clock(r: number, z: number, face: Colour, ring: Colour, mark: Colour = PAINT.gold): Geo[] {
  const disc = (R: number, c: Colour, at: number) =>
    column(R, R, 0.1, c, 32)
      .rotateX(Math.PI / 2)
      .translate(0, 0, at);
  const hand = (len: number, w: number, a: number) =>
    box(w, len, 0.05, mark)
      .rotateZ(a)
      .translate(0, 0, z + 0.4);
  return [
    disc(r, mark, z),
    disc(r * 0.96, ring, z + 0.06),
    disc(r * 0.64, mark, z + 0.12),
    disc(r * 0.6, face, z + 0.17),
    ...repeat(12, (i) =>
      box(r * (i % 3 ? 0.1 : 0.16), r * 0.24, 0.05, mark)
        .translate(0, r * 0.68, z + 0.19)
        .rotateZ((i * Math.PI) / 6),
    ),
    hand(r * 0.86, r * 0.07, -Math.PI / 3),
    hand(r * 0.56, r * 0.1, Math.PI / 3.3),
  ];
}

const ogee = (u: number): number => 0.62 * Math.sin((u * Math.PI) / 2) + 0.38 * u ** 5;

/**
 * Needle spire over a square tower with a curved gable on each side: starts at the corners (`eave`), closes to an
 * octagon at `neck` and runs to the point at `top`.
 */
function gabledSpire(
  w: number,
  eave: number,
  rise: number,
  neck: number,
  rNeck: number,
  top: number,
  wall: Colour,
): Geo[] {
  const N = 10;
  const h = w / 2 + 0.3;
  const ring = (f: (t: number, side: number) => P3): P3[] =>
    [0, 1, 2, 3].flatMap((s) => Array.from({ length: N }, (_, i) => f((2 * i) / N - 1, s)));
  const spin = ([x, y, z]: P3, s: number): P3 =>
    s === 0 ? [x, y, z] : s === 1 ? [z, y, -x] : s === 2 ? [-x, y, -z] : [-z, y, x];
  const edge = (t: number) => eave + rise * ogee(1 - Math.abs(t));
  const oct = (t: number, r: number): [number, number] => {
    const a = (t * Math.PI) / 4;
    const k = r * Math.min(1 / Math.cos(a), 1 / Math.cos(Math.PI / 4 - Math.abs(a)));
    return [k * Math.sin(a), k * Math.cos(a)];
  };
  const mid = (q: number, sag: number) =>
    ring((t, s) => {
      const [ox, oz] = oct(t, rNeck);
      const y0 = edge(t);
      return spin(
        [t * h + (ox - t * h) * q, y0 + (neck - y0) * (q - sag * Math.abs(t)), h + (oz - h) * q],
        s,
      );
    });
  const at = (r: number, y: number) =>
    ring((t, s) => {
      const [x, z] = oct(t, r);
      return spin([x, y, z], s);
    });
  const front: [number, number][] = Array.from({ length: N + 1 }, (_, i) => {
    const t = 1 - (2 * i) / N;
    return [(t * w) / 2, edge(t) - 0.12];
  });
  return [
    skin([mid(0, 0), mid(0.35, 0.14), mid(0.7, 0.14), at(rNeck, neck), at(0.12, top)], PAINT.copper),
    ...four(() => [
      slab([[-w / 2, eave - 1], [w / 2, eave - 1], ...front], 0.4, wall).translate(0, 0, w / 2),
      bar([w / 2, eave, w / 2], [w / 2, eave + 2.6, w / 2], 0.09, PAINT.copper),
      turned(
        [
          [0, 0],
          [0.24, 0.24],
          [0, 0.48],
        ],
        PAINT.gold,
        6,
      ).translate(w / 2, eave + 2.5, w / 2),
    ]),
    bar([0, top - 0.4, 0], [0, top + 2.2, 0], 0.07, PAINT.gold),
    turned(
      [
        [0, 0],
        [0.42, 0.42],
        [0, 0.84],
      ],
      PAINT.gold,
      10,
    ).translate(0, top, 0),
  ];
}

/** Lean-to roof with the wall below it: high edge at x = 0, low edge at x = w, along z, standing at y = `base`. */
const aisle = (w: number, low: number, high: number, len: number, base: number, wall: Colour): Geo[] => [
  slab(
    [
      [0, base],
      [w, base],
      [w, low],
      [0, high],
    ],
    len,
    wall,
  ).translate(0, 0, len / 2),
  slab(
    [
      [0, high + 0.08],
      [w + 0.5, low - 0.1],
      [w + 0.5, low + 0.25],
      [0, high + 0.45],
    ],
    len + 0.4,
    ROOF,
  ).translate(0, 0, len / 2 + 0.2),
];

function grossmuenster(): THREE.Object3D {
  const S = WARM;
  const L = 0xbfb394;
  const tower = (): Geo[] => {
    const W = 8.5;
    const H = W / 2;
    return [
      box(W, 45, W, S).translate(0, -6, 0),
      ...[10, 16.5, 24, 31.2].map((y) => box(W + 0.7, 0.45, W + 0.7, L).translate(0, y, 0)),
      box(W + 1.1, 0.6, W + 1.1, L).translate(0, 38.6, 0),
      ...four(() => [
        // pilasters at the corners
        ...[-1, 1].map((s) => box(0.9, 44, 0.16, L).translate(s * (H - 0.45), -5.5, H + 0.06)),
        // friezes of small arches below the cornices
        ...[15.9, 23.4, 30.6, 38].flatMap((y) =>
          repeat(9, (i) => box(0.32, 0.45, 0.1, 0x7d6e50).translate((i - 4) * 0.78, y, H + 0.05)),
        ),
        ...move(win(0.45, 2.2, L, H), 0, 11.8, 0),
        ...move(win(0.45, 2.2, L, H), 0, 18.6, 0),
        ...[-1.9, 1.9].flatMap((x) => [
          ...move(win(1.5, 4.9, L, H, true), x, 25.3, 0),
          box(0.16, 3.6, 0.1, L).translate(x, 25.3, H + 0.2),
          ...move(win(1.25, 3.6, L, H, true), x, 32.6, 0),
          box(0.14, 2.6, 0.1, L).translate(x, 32.6, H + 0.2),
        ]),
        // gallery
        box(W + 0.9, 0.22, 0.25, L).translate(0, 40.5, H + 0.3),
        ...repeat(12, (i) => box(0.24, 1.35, 0.2, L).translate((i - 5.5) * 0.78, 39.2, H + 0.3)),
      ]),
      // octagon with its tall openings and gablets
      column(3.5, 3.3, 9.4, S, 8)
        .rotateY(Math.PI / 8)
        .translate(0, 39.1, 0),
      column(3.7, 3.7, 0.4, L, 8)
        .rotateY(Math.PI / 8)
        .translate(0, 48.3, 0),
      ...repeat(8, (i) =>
        turn(
          [
            ...move(win(0.85, 6.2, L, 3.12, true, 0x4a463c), 0, 40.6, 0),
            box(0.14, 4.6, 0.1, L).translate(0, 40.6, 3.3),
            slab(
              [
                [-1.2, 0],
                [1.2, 0],
                [0, 1.8],
              ],
              0.3,
              L,
            ).translate(0, 47.1, 3.4),
            column(0.2, 0.08, 9.8, L, 5).translate(1.36, 39.1, 3.26),
          ],
          (i * Math.PI) / 4,
        ),
      ),
      turned(
        [
          [3.3, 0],
          [3.3, 0.9],
          [3.05, 2.2],
          [2.4, 3.6],
          [1.35, 4.7],
          [0.45, 5.2],
          [0.3, 5.5],
        ],
        0x5b4136,
        16,
      ).translate(0, 48.7, 0),
      turned(
        [
          [0.3, 0],
          [0.55, 0.5],
          [0.2, 1],
          [0.8, 1.7],
          [0.2, 2.3],
          [0.12, 3.4],
          [0, 4.2],
        ],
        0xc6b995,
        8,
      ).translate(0, 54, 0),
    ];
  };
  const side = (s: number): Geo[] => {
    // windows of the long sides: two rows in the aisle, pairs in the clerestory; `at` = place along the church
    const at = (z: number) => -s * z;
    const g: Geo[] = [
      ...repeat(6, (i) => [
        ...(i === 2 ? [] : move(win(1, 2.7, L, 13.3), at((i - 2.5) * 4.5 - 1), 1.6, 0)),
        ...move(win(1, 2.5, L, 13.3), at((i - 2.5) * 4.5 - 1), 7.6, 0),
      ]),
      ...repeat(7, (i) =>
        [-0.75, 0.75].flatMap((d) => move(win(0.7, 3.3, L, 7), at((i - 3) * 5 - 5.5) + d, 16.3, 0)),
      ),
      box(28, 0.3, 0.3, L).translate(at(-1), 6.3, 13.4),
      box(37, 0.35, 0.4, L).translate(at(-5.5), 20.6, 7.1),
    ];
    return turn(g, (s * Math.PI) / 2);
  };
  return model([
    ...move(tower(), -9.2, 0, 17.25),
    ...move(tower(), 9.2, 0, 17.25),
    // nave and choir
    box(14, 26, 38.5, S).translate(0, -5, -5.75),
    box(11.2, 27, 9.5, S).translate(0, -5, -29.5),
    gable(40, 6.3, 15, ROOF)
      .rotateY(Math.PI / 2)
      .translate(0, 21, -5.5),
    slab(
      [
        [-7, 21],
        [7, 21],
        [0, 27.1],
      ],
      0.5,
      S,
    ).translate(0, 0, -24.7),
    gable(9.8, 5.2, 12, ROOF)
      .rotateY(Math.PI / 2)
      .translate(0, 21.9, -29.9),
    slab(
      [
        [-5.6, 21.9],
        [5.6, 21.9],
        [0, 26.8],
      ],
      0.4,
      S,
    ).translate(0, 0, -33.9),
    ...move(aisle(6.3, 11.6, 14.6, 28, -5, S), 7, 0, -1),
    ...turn(move(aisle(6.3, 11.6, 14.6, 28, -5, S), 7, 0, 1), Math.PI),
    // west front between the towers
    box(10.2, 25.5, 9, S).translate(0, -5, 16.5),
    skin(
      [
        [
          [-5.2, 20.5, 21.3],
          [5.2, 20.5, 21.3],
          [5.2, 20.5, 12],
          [-5.2, 20.5, 12],
        ],
        [
          [-5.2, 20.8, 21.3],
          [5.2, 20.8, 21.3],
          [0.2, 27.1, 13],
          [-0.2, 27.1, 13],
        ],
      ],
      ROOF,
    ),
    box(10, 0.4, 0.4, L).translate(0, 19.9, 21.1),
    ...move(win(3, 9, L, 21), 0, 9.5, 0),
    ...repeat(5, (i) =>
      box(0.1, 3.6, 0.06, L)
        .rotateZ(0.6)
        .translate(1.1, 9.6 + i * 1.35, 21.2),
    ),
    ...repeat(5, (i) =>
      box(0.1, 3.6, 0.06, L)
        .rotateZ(-0.6)
        .translate(-1.1, 9.6 + i * 1.35, 21.26),
    ),
    ...side(1),
    ...side(-1),
    // portal in the south aisle
    ...move(turn([arch(3.4, 5.6, L, 13.42), arch(2, 4, DARK, 13.5)], Math.PI / 2), 0, -1, -3.25),
    // the seated Charlemagne on the south tower
    ...move(
      [
        box(1.9, 0.5, 1.5, L),
        box(1.3, 2, 0.9, 0x8f8266).translate(0, 0.5, 0),
        box(1.2, 0.9, 1.4, 0x8f8266).translate(0, 0.5, 0.1),
        column(0.35, 0.3, 0.7, 0x8f8266, 8).translate(0, 2.5, 0),
        column(0.42, 0.5, 0.25, PAINT.gold, 8).translate(0, 3.1, 0),
        box(0.12, 0.12, 1.5, PAINT.gold).translate(0.3, 1.5, 0.5),
      ].map((g) => g.rotateY(Math.PI / 2)),
      14.1,
      20.3,
      17.25,
    ),
    // four wings around the cloister, north of the choir
    ...move(
      turn(
        [
          ...[-1, 1].flatMap((a) => [
            box(29.5, 18, 9.6, S).translate(0, -4, a * 13.9),
            box(9.6, 18, 20, S).translate(a * 9.9, -4, 0),
            ...turn(
              repeat(7, (i) => [
                ...move(win(1.3, 3, L, 18.7), (i - 3) * 3.9, 2.2, 0),
                ...move(win(1.3, 3, L, 18.7), (i - 3) * 3.9, 8.6, 0),
              ]),
              a > 0 ? 0 : Math.PI,
            ),
            ...turn(
              repeat(9, (i) => [
                ...move(win(1.3, 3, L, 14.7), (i - 4) * 3.9, 2.2, 0),
                ...move(win(1.3, 3, L, 14.7), (i - 4) * 3.9, 8.6, 0),
              ]),
              (a * Math.PI) / 2,
            ),
          ]),
          loft(
            [
              [15.3, 19.3, 13.9],
              [9.9, 13.9, 20],
              [4.6, 8.6, 13.9],
            ],
            ROOF,
          ),
        ],
        -0.208,
      ),
      -22.9,
      0,
      -29.4,
    ),
    // ridge turret: open gilded lantern, dark red needle
    box(2, 2.4, 2, 0x7c1f1a).translate(0, 25.8, -23),
    ...repeat(8, (i) =>
      column(0.13, 0.13, 2.6, PAINT.gold, 5)
        .translate(0.95, 28, 0)
        .rotateY((i * Math.PI) / 4)
        .translate(0, 0, -23),
    ),
    column(0.5, 0.5, 2.6, 0x3b2a20, 8).translate(0, 28, -23),
    column(1.3, 0.75, 1.4, PAINT.gold, 8).translate(0, 30.5, -23),
    column(0.78, 0.06, 12.5, 0x8e1b18, 8).translate(0, 31.8, -23),
  ]);
}

function fraumuenster(): THREE.Object3D {
  const W = GREY;
  const L = 0xbdb59d;
  const T = 0xb59763;
  const TL = 0xc6ab78;
  const w = 8.1;
  const h = w / 2;
  const clad: Geo[] = [
    box(w, 41, w, T).translate(0, -2, 0),
    ...[9, 18, 27].map((y) => box(w + 0.5, 0.35, w + 0.5, TL).translate(0, y, 0)),
    ...four(() => [
      ...move(win(1.9, 5.2, TL, h, true), 0, 28.6, 0),
      box(0.16, 4, 0.1, TL).translate(0, 28.6, h + 0.2),
      ...move(win(0.8, 3, TL, h, true), 0, 20.5, 0),
      ...[-1, 1].map((s) => box(0.7, 27, 0.14, TL).translate(s * (h - 0.35), -1, h + 0.05)),
      ...move(clock(2.75, h + 0.02, 0x3a332a, 0x2a2622), 0, 38.6, 0),
    ]),
    ...gabledSpire(w, 38.2, 8.4, 49.5, 2.55, 77, T),
  ];
  // worked out around 2683274 / 1247132, then moved to the circle that takes just the buildings of the church
  return model(
    move(
      [
        ...move(clad, 5.5, 0, 19.3),
        // nave and choir: one long roof, hipped towards the river
        box(14.9, 21.7, 59.2, W).translate(-5.2, -2, 4.1),
        gable(52, 7.4, 16, ROOF)
          .rotateY(Math.PI / 2)
          .translate(-5.2, 19.6, 0.2),
        skin(
          [
            [
              [-13.2, 19.6, 34.2],
              [2.8, 19.6, 34.2],
              [2.8, 19.6, 26.1],
              [-13.2, 19.6, 26.1],
            ],
            [
              [-5.2, 27, 26.2],
              [-5.2, 27, 26.2],
              [-5.2, 27, 26.1],
              [-5.2, 27, 26.1],
            ],
          ],
          ROOF,
        ),
        slab(
          [
            [-12.6, 19.6],
            [2.2, 19.6],
            [-5.2, 26.6],
          ],
          0.5,
          W,
        ).translate(0, 0, -25.3),
        // transept: short arm to the square, broad arm to the cloister
        box(14, 21.7, 11.2, W).translate(2.75, -2, 10.3),
        gable(15.4, 7.2, 12.2, ROOF).translate(2.5, 19.6, 10.3),
        slab(
          [
            [-5.6, 19.6],
            [5.6, 19.6],
            [0, 26.2],
          ],
          0.5,
          W,
        )
          .rotateY(Math.PI / 2)
          .translate(9.8, 0, 10.3),
        box(13.8, 21.7, 18.4, W).translate(-12.1, -2, 13.8),
        hip(23, 7.6, 19.4, 9, ROOF).translate(-8, 19.6, 13.8),
        ...move(
          turn(
            [-3.1, 0, 3.1].flatMap((x) => move(win(1.5, x ? 9 : 10.5, L, 9.75, true), x, 6.5, 0)),
            Math.PI / 2,
          ),
          0,
          0,
          10.3,
        ),
        // aisles and the wing of the cloister
        ...move(aisle(5.2, 8.6, 12.4, 29.6, -2, W), 2.3, 0, -10.3),
        ...move(turn(aisle(4.5, 7, 12.2, 29, -2, W), Math.PI), -12.7, 0, -10.3),
        box(4.4, 7, 17, PAINT.plaster).translate(-19.4, -1, -4.5),
        gable(17.4, 2, 5.2, ROOF)
          .rotateY(Math.PI / 2)
          .translate(-19.4, 6, -4.5),
        ...move(
          turn(
            repeat(6, (i) => [
              ...move(win(1.5, 4.6, L, 7.5, true), (i - 2.5) * 4.6, 2.4, 0),
              ...move(win(1.3, 4.4, L, 2.25, true), (i - 2.5) * 4.6, 13.8, 0),
            ]),
            Math.PI / 2,
          ),
          0,
          0,
          -10.3,
        ),
        // tall round-arched choir windows (glass by Chagall: dark from outside)
        ...[0x2b3d5e, 0x5a5836, 0x2c4d44].flatMap((c, i) =>
          move(win(1.3, 11, L, 33.7, false, c), -9.2 + i * 4, 5.5, 0),
        ),
        ...[28, 31.6].flatMap((z) =>
          move(turn(win(1.2, 10, L, 2.25, false, 0x33445a), Math.PI / 2), 0, 6, z),
        ),
        ...[26.5, 30.5].flatMap((z) =>
          move(turn(win(1.2, 10, L, 0, false, 0x33445a), -Math.PI / 2), -12.65, 6, z),
        ),
        box(15.3, 0.4, 0.3, L).translate(-5.2, 18.9, 33.8),
        box(15.3, 0.35, 0.3, L).translate(-5.2, 4.2, 33.8),
        ...[-12.3, -7.2, -3.2, 1.9].map((x) => box(0.7, 21, 0.25, L).translate(x, -2, 33.75)),
        // west window
        ...move(turn(win(4.4, 10, L, 0, true), Math.PI), -5.2, 7.5, -25.5),
        // sacristy beside the tower
        box(6.2, 10, 7, W).translate(5.9, -2, 26.8),
        hip(7.2, 3, 8, 1.5, ROOF).translate(5.9, 8, 26.8),
        ...[4.4, 7.4].flatMap((x) => move(win(0.9, 3, L, 30.3), x, 2.6, 0)),
      ],
      -3.2,
      0,
      -3.84,
    ),
  );
}

function stPeter(): THREE.Object3D {
  const W = 0xd6d3c8;
  const L = 0xb6b2a5;
  const SHINGLE = 0x5d5a55;
  const w = 10.5;
  const h = w / 2;
  const tower: Geo[] = [
    box(w, 39, w, W).translate(0, -2, 0),
    ...[13.5, 25.6].map((y) => box(w + 0.6, 0.4, w + 0.6, L).translate(0, y, 0)),
    box(w + 0.7, 0.5, w + 0.7, L).translate(0, 36.5, 0),
    ...four(() => [
      // the largest church clock of Europe, 8.7 m across, with the belfry window in its middle
      ...clock(4.35, h + 0.02, W, 0x1e2530).map((g) => g.translate(0, 31.3, 0)),
      arch(1.7, 4.6, DARK, h + 0.35, true).translate(0, 29, 0),
      box(0.16, 3.4, 0.04, W).translate(0, 29, h + 0.37),
      ...move(win(0.7, 2.6, L, h, true), 0, 19, 0),
      ...move(win(0.6, 2.2, L, h, true), 0, 8.5, 0),
      // dormer turret at the foot of the spire
      box(1.3, 2.4, 2, W).translate(0, 37.3, 4.6),
      box(0.6, 0.9, 0.1, DARK).translate(0, 38.3, 5.6),
      loft(
        [
          [1, 1, 39.6],
          [0.45, 0.45, 40.9],
          [0.05, 0.05, 43],
        ],
        SHINGLE,
      ).translate(0, 0, 4.7),
      turned(
        [
          [0, 0],
          [0.22, 0.22],
          [0, 0.44],
        ],
        PAINT.gold,
        6,
      ).translate(0, 43, 4.7),
    ]),
    loft(
      [
        [5.95, 5.95, 36.9],
        [4.7, 4.7, 38.9],
        [3.6, 3.6, 41.8],
        [2.7, 2.7, 45.5],
        [1.75, 1.75, 51],
        [0.16, 0.16, 61.5],
      ],
      SHINGLE,
    ),
    ...[1, -1].flatMap((a) =>
      [1, -1].flatMap((b) => {
        const e: P3[] = [
          [5.95, 36.9, 0],
          [4.7, 38.9, 0],
          [3.6, 41.8, 0],
          [2.7, 45.5, 0],
          [1.75, 51, 0],
          [0.16, 61.5, 0],
        ];
        return e
          .slice(1)
          .map(([r, y], i) =>
            bar([a * e[i]![0], e[i]![1], b * e[i]![0]], [a * r, y, b * r], 0.1, PAINT.copper, 4),
          );
      }),
    ),
    bar([0, 61, 0], [0, 66, 0], 0.08, PAINT.gold),
    turned(
      [
        [0, 0],
        [0.5, 0.5],
        [0, 1],
      ],
      PAINT.gold,
      10,
    ).translate(0, 62.2, 0),
    box(0.06, 0.9, 1.5, PAINT.white).translate(0, 64.7, 0.8),
  ];
  return model([
    ...move(tower, -2.9, 0, 9.35),
    box(21.8, 13, 35, PAINT.white).translate(-2.4, -2, -11.5),
    gable(36, 8.5, 23, ROOF)
      .rotateY(Math.PI / 2)
      .translate(-2.4, 11, -11.5),
    ...[5.9, -28.5].map((z) =>
      slab(
        [
          [-13.3, 11],
          [8.5, 11],
          [-2.4, 19.1],
        ],
        0.5,
        PAINT.white,
      ).translate(0, 0, z),
    ),
    // long sides: round-arched windows above, oval ones below
    ...[1, -1].flatMap((s) =>
      move(
        turn(
          repeat(5, (i) => [
            ...move(win(1.5, 3.4, L, 10.9), (i - 2) * 6, 6.2, 0),
            turned(
              [
                [0, 0],
                [0.95, 0.01],
              ],
              L,
              14,
            )
              .rotateX(Math.PI / 2)
              .translate((i - 2) * 6, 3.2, 10.96),
            turned(
              [
                [0, 0],
                [0.7, 0.01],
              ],
              DARK,
              14,
            )
              .rotateX(Math.PI / 2)
              .translate((i - 2) * 6, 3.2, 11.01),
          ]),
          (s * Math.PI) / 2,
        ),
        -2.4,
        0,
        -12.5,
      ),
    ),
  ]);
}

/** Winged figure on a plinth. */
const genius = (h: number, arm: number): Geo[] => [
  box(h * 0.42, h * 0.12, h * 0.36, PAINT.white),
  column(h * 0.16, h * 0.08, h * 0.55, PAINT.white, 7).translate(0, h * 0.1, 0),
  column(h * 0.07, h * 0.06, h * 0.14, PAINT.white, 7).translate(0, h * 0.66, 0.02),
  ...[-1, 1].map((s) =>
    slab(
      [
        [0, 0],
        [s * h * 0.17, h * 0.05],
        [s * h * 0.34, h * 0.42],
        [s * h * 0.2, h * 0.34],
        [0, h * 0.2],
      ],
      0.12,
      PAINT.white,
    ).translate(0, h * 0.42, -h * 0.07),
  ),
  bar([0, h * 0.58, 0.05], [arm * h * 0.2, h * 0.92, 0.15], h * 0.03, PAINT.white, 5),
  column(h * 0.12, h * 0.05, h * 0.34, PAINT.white, 6).translate(-arm * h * 0.2, h * 0.08, h * 0.08),
  column(h * 0.11, h * 0.05, h * 0.28, PAINT.white, 6).translate(arm * h * 0.2, h * 0.08, h * 0.08),
];

function opernhaus(): THREE.Object3D {
  const W = CREAM;
  const L = PAINT.white;
  const R = 0xb9b3a2;
  const ROOFD = 0x3d444b;
  const pane = (w: number, h: number, z: number): Geo[] => win(w, h, L, z, false, 0x4a5a64);
  const pavilion = (s: number): Geo[] => [
    box(6, 20.5, 3.4, W).translate(0, -3, 29.8),
    box(6.05, 8.6, 3.5, R).translate(0, -3, 29.85),
    ...repeat(5, (i) => box(6.1, 0.08, 3.56, 0x8f8a7c).translate(0, 1.2 + i * 0.85, 29.86)),
    box(6.5, 0.35, 3.8, L).translate(0, 7, 29.9),
    ...[-2.35, 2.35].map((x) => box(1, 7.6, 0.3, L).translate(x, 7.3, 31.55)),
    ...[-2.35, 2.35].map((x) => box(1.3, 0.8, 0.4, L).translate(x, 14.3, 31.6)),
    box(6.5, 1.3, 3.8, L).translate(0, 15.1, 29.9),
    box(7.2, 0.35, 4.3, L).translate(0, 16.35, 29.95),
    slab(
      [
        [-3.6, 0],
        [3.6, 0],
        [0, 1.5],
      ],
      3.6,
      L,
    ).translate(0, 16.7, 32),
    box(4.4, 1.9, 3, L).translate(0, 16.7, 29.6),
    ...move(genius(4.9, -s), 0, 18.6, 30),
    ...move(pane(1.8, 3.1, 31.6), 0, 2.4, 0),
    ...move(pane(1.8, 4, 31.5), 0, 8.5, 0),
    column(0.85, 0.85, 0.12, L, 16)
      .rotateX(Math.PI / 2)
      .translate(0, 14, 31.5),
    column(0.6, 0.6, 0.12, ROOFD, 16)
      .rotateX(Math.PI / 2)
      .translate(0, 14, 31.56),
  ];
  const long = (n: number): Geo[] => [
    ...repeat(n, (i) => [
      ...move(pane(1.5, 2.8, 0.1), i * 4.3, 2.5, 0),
      ...move(pane(1.6, 3.9, 0), i * 4.3, 8.5, 0),
      box(0.8, 7.7, 0.25, L).translate(i * 4.3 + 2.15, 7.3, 0.08),
    ]),
  ];
  const flag = (x: number, c: Colour, c2: Colour): Geo[] => [
    bar([x, 7.5, 33.6], [x, 16.4, 35.2], 0.07, L),
    box(1.7, 1.9, 0.06, c).translate(x + 0.9, 13.9, 34.8),
    box(1.1, 0.34, 0.12, c2).translate(x + 0.9, 14.7, 34.8),
    box(0.34, 1.1, 0.12, c2).translate(x + 0.9, 14.3, 34.8),
  ];
  return model([
    // body: rusticated ground floor, main floor, cornice, balustrade
    box(34.6, 20, 57, W).translate(0, -3, 0),
    box(36.6, 20.06, 25, W).translate(0, -3, -16.1),
    box(34.8, 10, 57.2, R).translate(0, -3, 0),
    box(36.8, 10.02, 25.2, R).translate(0, -3, -16.1),
    box(35.2, 0.35, 57.6, L).translate(0, 7, 0),
    box(37.2, 0.37, 25.6, L).translate(0, 7, -16.1),
    box(35, 1.2, 57.4, L).translate(0, 15.1, 0),
    box(37, 1.22, 25.4, L).translate(0, 15.1, -16.1),
    box(36, 0.4, 58.4, L).translate(0, 16.3, 0),
    box(38, 0.42, 26.4, L).translate(0, 16.3, -16.1),
    box(33.6, 0.3, 56, 0x8d8b84).translate(0, 16.8, 0),
    ...[-16.7, 16.7].flatMap((x) => [
      box(0.35, 0.2, 40, L).translate(x, 17.9, 8.4),
      ...repeat(30, (i) => box(0.25, 1.2, 0.4, L).translate(x, 16.7, 27.5 - i * 1.35)),
    ]),
    ...[-14.4, 14.4].flatMap((x) => [
      box(5, 0.2, 0.35, L).translate(x, 17.9, 28),
      ...repeat(7, (i) => box(0.4, 1.2, 0.25, L).translate(x + (i - 3) * 0.75, 16.7, 28)),
      box(1.7, 1.5, 1.7, L).translate(x * 1.11, 16.7, 27.3),
      ...move(genius(3.1, Math.sign(x)), x * 1.11, 18.2, 27.3),
      ...move(pane(1.7, 3.1, 28.6), x, 2.4, 0),
      ...move(pane(1.8, 3.6, 28.5), x, 8.5, 0),
      ...[-2.4, 2.4].map((d) => box(0.8, 7.7, 0.25, L).translate(x + d, 7.3, 28.6)),
    ]),
    ...move(pavilion(-1), -8.7, 0, 0),
    ...move(pavilion(1), 8.7, 0, 0),
    // loggia: warm wall, arched windows, four columns, entablature with balustrade
    box(11.5, 8, 0.4, 0xbc9f72).translate(0, 7.3, 28.55),
    ...[-3.5, 0, 3.5].flatMap((x) => [
      ...move(pane(1.9, 4.2, 28.75), x, 8, 0),
      column(0.75, 0.75, 0.12, L, 14)
        .rotateX(Math.PI / 2)
        .translate(x, 13.8, 28.75),
      column(0.5, 0.5, 0.12, ROOFD, 14)
        .rotateX(Math.PI / 2)
        .translate(x, 13.8, 28.82),
    ]),
    ...[-5.2, -1.75, 1.75, 5.2].flatMap((x) => [
      column(0.5, 0.42, 7, L, 12).translate(x, 7.4, 30.8),
      box(1.2, 0.8, 1.2, L).translate(x, 14.3, 30.8),
    ]),
    box(11.5, 1.6, 2.8, L).translate(0, 15.1, 29.9),
    box(11.5, 0.3, 3.4, L).translate(0, 16.6, 29.9),
    box(11.5, 0.2, 0.35, L).translate(0, 18, 31),
    ...repeat(14, (i) => box(0.4, 1.2, 0.25, L).translate((i - 6.5) * 0.8, 16.85, 31)),
    // porch with paired columns, glazed behind
    box(13, 4.6, 7.2, R).translate(0, -3, 32.2),
    box(11, 4.7, 0.2, 0x3a4044).translate(0, 1.6, 33.5),
    ...repeat(8, (i) => box(0.12, 4.7, 0.12, PAINT.gold).translate((i - 3.5) * 1.5, 1.6, 33.66)),
    ...[-5.6, -4.8, -2.3, -1.5, 1.5, 2.3, 4.8, 5.6].map((x) =>
      column(0.33, 0.28, 4.7, L, 10).translate(x, 1.6, 35),
    ),
    box(12.6, 1, 6.4, L).translate(0, 6.3, 32.3),
    box(12.4, 0.2, 0.3, L).translate(0, 8.3, 35.2),
    ...repeat(15, (i) => box(0.35, 1.05, 0.22, L).translate((i - 7) * 0.85, 7.3, 35.2)),
    ...repeat(4, (i) => box(14 + i * 0.7, 1.3 - i * 0.35 + 3, 1, 0xa7a293).translate(0, -3, 36.2 + i * 0.5)),
    ...flag(-5.9, PAINT.red, L),
    ...flag(4.2, 0x2a62a8, 0x2a62a8),
    // windows of the long sides
    ...move(turn(long(7), Math.PI / 2), 17.4, 0, 25),
    ...move(turn(long(7), -Math.PI / 2), -17.4, 0, -0.8),
    ...move(turn(long(6), Math.PI / 2), 18.4, 0, -5),
    ...move(turn(long(6), -Math.PI / 2), -18.4, 0, -26.5),
    // auditorium: flat eight-sided roof with a small lantern
    column(14, 0.6, 4.6, ROOFD, 8)
      .rotateY(Math.PI / 8)
      .translate(0, 17, 8),
    ...repeat(8, (i) =>
      bar([12.9, 17.2, 0], [0.5, 21.7, 0], 0.13, 0x9ba0a3, 4)
        .rotateY(((i + 0.5) * Math.PI) / 4)
        .translate(0, 0, 8),
    ),
    turned(
      [
        [1.2, 0],
        [1.2, 0.8],
        [0.9, 1.5],
        [0.2, 2],
        [0.06, 3.4],
      ],
      ROOFD,
      8,
    ).translate(0, 21, 8),
    // fly tower with its curved mansard roof
    box(23, 7.4, 16.7, W).translate(0, 16.5, -12.7),
    box(24, 0.6, 17.7, L).translate(0, 23.6, -12.7),
    ...[-1, 1].flatMap((s) =>
      repeat(5, (i) => box(1.3, 2.6, 0.2, 0x35424a).translate((i - 2) * 4, 19.6, -12.7 + s * 8.4)),
    ),
    loft(
      [
        [11.4, 8.2, 24.2],
        [10.9, 7.7, 26.2],
        [9.8, 6.7, 28.4],
        [8, 5, 30.4],
        [6.9, 3.9, 31.2],
        [6.9, 3.9, 31.7],
        [0.01, 0.01, 31.8],
      ],
      ROOFD,
    ).translate(0, 0, -12.7),
    ...[-1, 1].flatMap((s) => [
      bar([-6.6, 32.4, s * 3.6 - 12.7], [6.6, 32.4, s * 3.6 - 12.7], 0.07, ROOFD, 4),
      bar([s * 4, 31.6, -12.7], [s * 4, 34.6, -12.7], 0.1, ROOFD, 5),
    ]),
  ]);
}

function zollikon(): THREE.Object3D {
  const W = PAINT.white;
  const L = 0xaaa595;
  const w = 7.2;
  const h = w / 2;
  const tower: Geo[] = [
    box(w, 31.4, w, W).translate(0, -3, 0),
    box(w + 0.35, 0.3, w + 0.35, 0x6b675c).translate(0, 18.6, 0),
    ...four(() => [
      ...move(win(1.3, 4.2, L, h, true), 0, 20.2, 0),
      box(0.14, 3.2, 0.1, L).translate(0, 20.2, h + 0.2),
      ...clock(2.45, h + 0.02, 0x5f9dad, 0x2b2a26).map((g) => g.translate(0, 28.3, 0)),
    ]),
    ...gabledSpire(w, 28.4, 5.2, 35.2, 2.35, 55, W),
  ];
  const roof: P3[][] = [
    [
      [6.5, 8.2, 5.9],
      [16.3, 8.2, 5.9],
      [18.6, 8.2, 3.2],
      [18.6, 8.2, -1.6],
      [16.3, 8.2, -4.3],
      [6.5, 8.2, -4.3],
    ],
    [
      [6.5, 12.9, 0.9],
      [13.6, 12.9, 0.9],
      [13.6, 12.9, 0.8],
      [13.6, 12.9, 0.7],
      [13.6, 12.9, 0.7],
      [6.5, 12.9, 0.7],
    ],
  ];
  const choir: [number, number][] = [
    [7, -5.4],
    [16, -5.4],
    [18.1, -3],
    [18.1, 1.4],
    [16, 3.8],
    [7, 3.8],
  ];
  return model([
    ...move(tower, -12.5, 0, -3.4),
    // nave, the roof reaching lower on the hill side
    slab(
      [
        [-7.6, -3],
        [9.6, -3],
        [9.6, 5],
        [1.6, 12.6],
        [-7.6, 7.2],
      ],
      19.8,
      W,
    )
      .rotateY(Math.PI / 2)
      .translate(7, 0, 0),
    slab(
      [
        [10.2, 4.7],
        [10.2, 5.1],
        [1.6, 13.3],
        [-8.2, 7.4],
        [-8.2, 7],
        [1.6, 12.9],
      ],
      20.6,
      0x66503f,
    )
      .rotateY(Math.PI / 2)
      .translate(7.3, 0, 0),
    // choir with three-sided end
    slab(choir, 11.2, W)
      .rotateX(-Math.PI / 2)
      .translate(0, 8.2, 0),
    skin(roof, 0x66503f),
    ...[9.8, 14].flatMap((x) => move(win(1.4, 4.6, L, 5.4, true), x, 2.4, 0)),
    ...move(turn(win(1.4, 4.6, L, 0, true), Math.PI / 2), 18.1, 2.4, 0.8),
  ]);
}

function witikon(): THREE.Object3D {
  const W = PAINT.white;
  const TILE = 0x5b5650;
  const ring = (pts: readonly (readonly [number, number])[], y: number, k = 1): P3[] =>
    pts.map(([x, z]): P3 => [x * k, y, z * k]);
  // tower: long octagon, slimmer towards the top, open from side to side where the bells hang
  const full = [
    [2.1, 2.8],
    [4, 1.5],
    [4, -1.5],
    [2.1, -2.8],
    [-2.1, -2.8],
    [-4, -1.5],
    [-4, 1.5],
    [-2.1, 2.8],
  ] as const;
  const half = (s: number) =>
    (
      [
        [1.15, 2.8],
        [2.1, 2.8],
        [4, 1.5],
        [4, -1.5],
        [2.1, -2.8],
        [1.15, -2.8],
      ] as const
    ).map(([x, z]): [number, number] => [x * s, z]);
  const k = (y: number) => 1 - (0.15 * y) / 34.6;
  const bell = (y: number, r: number): Geo[] => [
    turned(
      [
        [r, 0],
        [r * 0.78, r * 0.35],
        [r * 0.55, r],
        [r * 0.42, r * 1.5],
        [0, r * 1.7],
      ],
      0x5f6b60,
      14,
    ).translate(0, y, 0),
    box(2.3, 0.22, 0.3, 0x4a4f4d).translate(0, y + r * 1.75, 0),
  ];
  const tower: Geo[] = [
    skin([ring(full, -2, k(-2)), ring(full, 20, k(20)), ring(full, 20, 0)], W),
    ...[-1, 1].map((s) => skin([ring(half(s), 20, k(20)), ring(half(s), 31, k(31))], W)),
    skin([ring(full, 31, 0), ring(full, 31, k(31)), ring(full, 34.6, k(34.6))], W),
    // thin shadow lines beside the front
    ...[1, -1].flatMap((f) =>
      [-1, 1].map((s) => bar([s * 2.12, 0, f * 2.84], [s * 1.81, 34.4, f * 2.42], 0.1, 0x9b9a94, 4)),
    ),
    ...bell(20.5, 1),
    ...bell(23.5, 0.85),
    ...bell(26.2, 0.72),
    ...bell(28.6, 0.58),
    ...[0, Math.PI].flatMap((a) =>
      turn(
        clock(1.35, 2.5, 0xa84a42, 0xc98a80, 0xe6d9c0).map((g) => g.translate(0, 32.8, 0)),
        a,
      ),
    ),
    // cap with a wide eave, copper lantern, weathercock
    skin([ring(full, 34.5, 0), ring(full, 34.5, 1.08), ring(full, 35, 1.13)], W),
    skin([ring(full, 35, 1.15), ring(full, 35.25, 1.15), ring(full, 36.7, 0.2)], TILE),
    box(2.1, 1.7, 2.1, PAINT.copper).translate(0, 36, 0),
    box(1.6, 0.8, 2.2, DARK).translate(0, 36.5, 0),
    box(2.2, 0.8, 1.6, DARK).translate(0, 36.5, 0),
    hip(2.7, 0.5, 2.7, 0, PAINT.copper).translate(0, 37.7, 0),
    bar([0, 38, 0], [0, 40.6, 0], 0.07, PAINT.copper),
    slab(
      [
        [-0.7, 0.5],
        [-0.2, 0.1],
        [0.3, 0.2],
        [0.6, 0.9],
        [0.4, 1.1],
        [0.1, 0.6],
        [-0.4, 0.8],
        [-0.8, 1.1],
      ],
      0.1,
      PAINT.copper,
    ).translate(0, 40.2, 0.05),
  ];
  // church: six uneven sides under a tent roof, white walls without windows towards the forecourt
  const plan: readonly (readonly [number, number])[] = [
    [-4, 9.5],
    [-7.5, -15],
    [-3, -23],
    [12.5, -22.5],
    [18.5, -14.5],
    [13, 9.7],
  ];
  const [ax, az] = [2.7, -9];
  const around = (y: number, q: number): P3[] =>
    plan.map(([x, z]): P3 => [ax + (x - ax) * q, y, az + (z - az) * q]);
  return model([
    ...move(turn(tower, 0.12), -13.1, 0, 5.7),
    skin([around(-2, 1), around(9.9, 1)], W),
    skin([around(9.7, 0.98), around(9.9, 1.07), around(10.3, 1.075)], W),
    skin([around(10.3, 1.085), around(10.6, 1.085), around(16.2, 0.002)], TILE),
    bar([ax, 16, az], [ax, 18, az], 0.06, PAINT.gold),
    bar([ax - 0.5, 17.4, az], [ax + 0.5, 17.4, az], 0.06, PAINT.gold),
    // porch on the forecourt
    hip(8, 1.9, 7.6, 2, TILE).translate(5, 3.5, 12.6),
    box(7.4, 0.4, 7, W).translate(5, 3.1, 12.6),
    ...[2, 4, 6.2, 8].map((x) => box(0.4, 5.2, 0.5, W).translate(x, -2, 15.3)),
    box(3.4, 5, 0.2, PAINT.darkWood).translate(5, -2, 9.9),
    box(7, 2.15, 6.8, PAINT.concrete).translate(5, -2, 12.8),
  ]);
}

export const LANDMARKS: RouteLandmark[] = [
  { name: 'Fraumünster', e: 2683278, n: 1247135, facing: 93, replaceM: 26, clearM: 40, build: fraumuenster },
  {
    name: 'Kirche St. Peter',
    e: 2683248,
    n: 1247284,
    facing: 78.6,
    replaceM: 14,
    clearM: 22,
    build: stPeter,
  },
  {
    name: 'Grossmünster',
    e: 2683484.2,
    n: 1247174.7,
    facing: 304.5,
    replaceM: 30.5,
    clearM: 40,
    build: grossmuenster,
  },
  {
    name: 'Neue Kirche Witikon',
    e: 2686728,
    n: 1245868,
    facing: 270,
    replaceM: 15,
    clearM: 32,
    build: witikon,
  },
  {
    name: 'Reformierte Kirche Zollikon',
    e: 2685830,
    n: 1243658,
    facing: 175.8,
    replaceM: 15,
    clearM: 60,
    build: zollikon,
  },
  {
    name: 'Opernhaus Zürich',
    e: 2683712,
    n: 1246601.5,
    facing: 333.4,
    replaceM: 12,
    clearM: 66,
    lift: -1.8,
    build: opernhaus,
  },
];
