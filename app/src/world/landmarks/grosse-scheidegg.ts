/** Landmarks between Meiringen, the Grosse Scheidegg and Grindelwald. */
import * as THREE from 'three';
import { bar, box, column, gable, hip, model, paint, PAINT, repeat, slab, turned } from './kit';
import type { RouteLandmark } from './types';

type Geo = THREE.BufferGeometry;
type V3 = readonly [number, number, number];
type V2 = readonly [number, number];

const CREAM = 0xdfd9c2;
const SHINGLE = 0x6f6a62;
const BROWN_ROOF = 0x5b4a3e;
const DARK = 0x1b1a1a;

/** Flat faces from corner lists. */
function facets(faces: readonly (readonly V3[])[], colour: THREE.ColorRepresentation): Geo {
  const pos: number[] = [];
  for (const f of faces) for (let i = 1; i + 1 < f.length; i++) pos.push(...f[0]!, ...f[i]!, ...f[i + 1]!);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return paint(g, colour);
}

/** Upright walls over an outline in the x/z plane. */
const walls = (outline: readonly V2[], y0: number, y1: number, colour: THREE.ColorRepresentation): Geo =>
  facets(
    outline.map(([x, z], i) => {
      const [u, w] = outline[(i + 1) % outline.length]!;
      return [
        [x, y0, z],
        [u, y0, w],
        [u, y1, w],
        [x, y1, z],
      ] as V3[];
    }),
    colour,
  );

/** Turns a group of parts that was made for a wall looking to +z and moves it. */
const put = (parts: readonly Geo[], rot: number, x: number, y: number, z: number): Geo[] =>
  parts.map((p) => p.rotateY(rot).translate(x, y, z));

/** Ridge along z instead of x. */
const gableZ = (w: number, rise: number, d: number, colour: THREE.ColorRepresentation): Geo =>
  gable(d, rise, w, colour).rotateY(Math.PI / 2);

/** Round-arched pane, lower edge at y = 0. */
function arch(w: number, h: number, colour: THREE.ColorRepresentation, depth = 0.1, n = 8): Geo {
  const r = w / 2;
  const top = Array.from({ length: n + 1 }, (_, i): V2 => {
    const a = (Math.PI * i) / n;
    return [Math.cos(a) * r, h - r + Math.sin(a) * r];
  });
  return slab([[-r, 0], [r, 0], ...top], depth, colour).translate(0, 0, depth);
}

/** Window centred at x / y on a wall at z = 0, with open shutters if a colour is given. */
function win(
  x: number,
  y: number,
  w: number,
  h: number,
  shutter?: number,
  frame: number = PAINT.white,
): Geo[] {
  const out = [
    box(w + 0.24, h + 0.24, 0.12, frame).translate(x, y - h / 2 - 0.12, 0),
    box(w, h, 0.1, PAINT.glass).translate(x, y - h / 2, 0.06),
    box(0.08, h, 0.06, frame).translate(x, y - h / 2, 0.12),
  ];
  if (shutter !== undefined)
    for (const s of [-1, 1])
      out.push(
        box(w * 0.48, h + 0.1, 0.14, shutter).translate(x + s * (w * 0.74 + 0.14), y - h / 2 - 0.05, 0.05),
      );
  return out;
}

/** Church with polygonal choir, the separate Romanesque tower in front of it. */
function michaelskirche(): THREE.Object3D {
  const stone = 0xa9a290;
  const hall: V2[] = [
    [-15.6, -9.4],
    [18, -9.4],
    [23.2, -4.2],
    [23.2, 4.8],
    [18.2, 9.9],
    [-15.6, 9.9],
  ];
  const e = 6.4;
  const roofOut = hall.map(([x, z]): V3 => [x + Math.sign(x) * 0.7, e, z + Math.sign(z) * 0.8]);
  const [a, b, c, d, f, g] = roofOut as [V3, V3, V3, V3, V3, V3];
  const P: V3 = [-16.3, 16.1, 0.3];
  const Q: V3 = [16.8, 16.1, 0.3];
  const parts: Geo[] = [
    walls(hall, -3, e + 0.4, PAINT.white),
    facets(
      [
        [a, b, Q, P],
        [b, c, Q],
        [c, d, Q],
        [d, f, Q],
        [f, g, P, Q],
      ],
      PAINT.slate,
    ),
    // west gable with its round window, lower porch in front
    facets(
      [
        [
          [-15.6, e, -9.4],
          [-15.6, 15.6, 0.3],
          [-15.6, e, 9.9],
        ],
      ],
      PAINT.white,
    ),
    column(1, 1, 0.16, PAINT.glass, 20)
      .rotateZ(Math.PI / 2)
      .translate(-15.55, 10.4, 0.3),
    box(5.2, 5, 18.4, PAINT.white).translate(-18.2, -3, 0.4),
    facets(
      [
        [
          [-21.5, 1.9, -9.4],
          [-21.5, 1.9, 10.2],
          [-15.5, 6.3, 10.2],
          [-15.5, 6.3, -9.4],
        ],
        [
          [-21.5, 1.9, 10.2],
          [-15.5, 6.3, 10.2],
          [-15.5, 1.9, 10.2],
        ],
        [
          [-21.5, 1.9, -9.4],
          [-15.5, 6.3, -9.4],
          [-15.5, 1.9, -9.4],
        ],
      ],
      PAINT.slate,
    ),
  ];
  for (const s of [1, -1])
    parts.push(
      ...put(
        repeat(6, (i) => [
          arch(1.9, 4.3, PAINT.sandstone, 0.08).translate(s * (i * 5.6 - 12.6), 1.2, 0),
          arch(1.5, 3.9, PAINT.glass, 0.14).translate(s * (i * 5.6 - 12.6), 1.4, 0),
        ]),
        s > 0 ? 0 : Math.PI,
        0,
        0,
        s > 0 ? 9.9 : -9.4,
      ),
    );
  // tower: 8.2 m square, turned against the church
  const W = 8.2;
  const H = 25.2;
  const t: Geo[] = [
    box(W, H + 3, W, stone).translate(0, -3, 0),
    box(W + 0.3, 4.4, W + 0.3, 0x8f8878).translate(0, -3, 0),
    box(W + 0.5, 1, W + 0.5, PAINT.darkWood).translate(0, H - 0.3, 0),
    turned(
      [
        [6.1, H + 0.3],
        [5.2, H + 1.7],
        [4.1, H + 4.6],
        [2.9, H + 9],
        [1.4, H + 14.8],
        [0.1, H + 19.4],
      ],
      0x3a3633,
      8,
    ),
    column(6.05, 6.05, 0.16, PAINT.darkWood, 8)
      .rotateY(Math.PI / 8)
      .translate(0, H + 0.24, 0),
    bar([0, H + 19, 0], [0, H + 22.2, 0], 0.09, PAINT.gold),
    column(0.35, 0.35, 0.7, PAINT.gold, 8).translate(0, H + 19.8, 0),
    box(1.1, 0.12, 0.12, PAINT.gold).translate(0, H + 21.3, 0),
  ];
  const side = (fresco: boolean): Geo[] => {
    const out: Geo[] = [];
    [
      [21.2, 3],
      [17.6, 3],
      [13.6, 3],
      [8.8, 2],
    ].forEach(([y, n]) => {
      const gap = 1.35;
      for (let i = 0; i < n!; i++)
        out.push(arch(0.95, 2.1, DARK, 0.1).translate((i - (n! - 1) / 2) * gap, y!, 0));
      out.push(box(n! * gap + 0.5, 0.18, 0.22, 0xbdb6a4).translate(0, y! - 0.2, 0));
    });
    if (fresco)
      out.push(
        box(2.5, 7.2, 0.08, 0xb39a7e).translate(-2.5, 3.6, 0),
        box(1.1, 4.6, 0.1, 0x9a6650).translate(-2.5, 4.4, 0.03),
        box(0.7, 0.8, 0.12, 0xc4a878).translate(-2.5, 9, 0.03),
      );
    return out;
  };
  for (let k = 0; k < 4; k++) {
    const r = (k * Math.PI) / 2;
    t.push(...put(side(k === 0), r, (Math.sin(r) * W) / 2, 0, (Math.cos(r) * W) / 2));
  }
  parts.push(...put(t, 0.335, 7.8, -0.6, 23.7));
  return model(parts);
}

/** Belle-époque hotel of 1905 with its older, lower west wing. */
function rosenlaui(): THREE.Object3D {
  const G = -1; // terrace in front lies lower than the middle of the house
  const Z = 6.1;
  const turquoise = 0x3f8f93;
  const trim = 0xbab7a6;
  const roof = 0x85817a;
  const parts: Geo[] = [
    box(21.4, 14.9, 12, CREAM).translate(0, -3, 0),
    gable(21.9, 4.1, 13, roof).translate(0, 11.8, 0),
    ...[-1, 1].flatMap((s) =>
      facets(
        [
          [
            [s * 11.02, 11.7, -6],
            [s * 11.02, 11.7, 6],
            [s * 11.02, 15.5, 0],
          ],
        ],
        CREAM,
      ),
    ),
    // end wall towards the road
    ...put(
      [-3.2, 0, 3.2].flatMap((x) => [
        ...[1, 4.3, 7.2, 10].flatMap((y) => win(x, y, 1, 1.7, turquoise)),
        ...(x ? [] : win(x, 12.9, 1, 1.4, turquoise)),
      ]),
      Math.PI / 2,
      10.7,
      0,
      0,
    ),
    // ochre ground floor, cornices
    box(21.5, 3.5, 0.1, PAINT.ochre).translate(0, G - 0.4, Z - 0.04),
    box(21.9, 0.22, 0.5, trim).translate(0, 11.5, Z),
  ];
  for (const x of [-7.6, -3.9, 0, 3.9, 7.6])
    parts.push(box(x ? 1.8 : 1.5, 2.5, 0.16, DARK).translate(x, G, Z + 0.02));
  // corner pavilions with pyramid roofs
  for (const s of [-1, 1]) {
    const x = s * 8.9;
    parts.push(
      box(4, 14.2, 4.6, CREAM).translate(x, 0, Z - 1.9),
      box(4.3, 0.3, 4.9, trim).translate(x, 11.5, Z - 1.9),
      hip(5.4, 1.7, 6, 0, roof).translate(x, 14.2, Z - 1.9),
      bar([x, 15.7, Z - 1.9], [x, 17.3, Z - 1.9], 0.07, PAINT.steel),
      ...[-1.9, 1.9].map((d) => box(0.3, 14, 0.14, trim).translate(x + d, 0.2, Z + 0.42)),
      ...put(
        [4.3, 7.2, 10, 12.7].flatMap((y) => win(0, y, 1.1, y > 12 ? 1.5 : 1.8, turquoise)),
        0,
        x,
        0,
        Z + 0.4,
      ),
    );
  }
  // middle: three axes with balconies, arched gable, two small dormers
  const wide = [
    [-4.7, 1.5],
    [0, 2.3],
    [4.7, 1.5],
  ] as const;
  for (const [x, w] of wide)
    for (const y of [4.3, 7.2, 10]) {
      parts.push(...put(win(x, y, w, 2.2, turquoise), 0, 0, 0, Z));
      if (y > 5)
        parts.push(
          box(w + 2.1, 0.16, 1.2, trim).translate(x, y - 1.35, Z + 0.6),
          box(w + 2.1, 0.08, 0.08, DARK).translate(x, y - 0.3, Z + 1.14),
          ...repeat(Math.round((w + 2) / 0.3) + 1, (i) =>
            box(0.05, 0.9, 0.05, DARK).translate(x - w / 2 - 1 + i * 0.3, y - 1.2, Z + 1.14),
          ),
        );
    }
  const bow = (w: number, h: number, rise: number): V2[] => [
    [-w / 2, 0],
    [w / 2, 0],
    ...repeatV(9, (i) => {
      const u = 1 - i / 4;
      return [(u * w) / 2, h + rise * (1 - Math.abs(u) ** 1.5)];
    }),
  ];
  parts.push(
    slab(bow(7.4, 1.5, 2), 5.4, CREAM).translate(0, 11.7, Z + 0.1),
    slab(bow(8.5, 1.75, 2.15), 6, roof, [bow(7.3, 1.45, 1.95).map(([x, y]): V2 => [x, y + 0.02])]).translate(
      0,
      11.7,
      Z + 0.8,
    ),
    ...put(win(0, 13, 2, 1.6, turquoise), 0, 0, 0, Z + 0.1),
    box(5, 0.75, 0.14, 0x23402f).translate(0, 11.05, Z + 0.1),
    box(4.4, 0.2, 0.18, PAINT.gold).translate(0, 11.33, Z + 0.1),
  );
  for (const s of [-1, 1])
    parts.push(
      box(2.1, 1.9, 4, CREAM).translate(s * 5.3, 11.7, Z - 2),
      gableZ(3, 1, 5, roof).translate(s * 5.3, 13.5, Z - 2),
      ...put(win(s * 5.3, 12.7, 0.9, 1.4, turquoise), 0, 0, 0, Z),
    );
  // long balcony above the striped awnings
  parts.push(
    box(21.8, 0.2, 1.9, trim).translate(0, 2.55, Z + 0.95),
    box(21.8, 0.08, 0.08, PAINT.steel).translate(0, 3.65, Z + 1.85),
    ...repeat(44, (i) => box(0.06, 0.95, 0.06, PAINT.steel).translate(-10.75 + i * 0.5, 2.7, Z + 1.85)),
    ...repeat(36, (i) =>
      box(0.6, 0.06, 1.9, i % 2 ? PAINT.white : 0xa8402f)
        .rotateX(0.35)
        .translate(-10.5 + i * 0.6, 2.05, Z + 1.2),
    ),
  );
  // link wing with dark red shutters
  const RED = 0x6e2721;
  parts.push(
    box(20, 11.8, 12.4, PAINT.white).translate(-20.5, -3, -1.5),
    gable(21, 3.6, 14.4, roof).translate(-20.9, 8.7, -1.6),
    box(20, 0.2, 0.12, trim).translate(-20.5, 5.4, 4.7),
    ...put(
      repeat(6, (i) => {
        const x = -12.7 - i * 2.75;
        return [...win(x, 7.2, 1, 1.5, RED), ...win(x, 3.9, 1, 1.9, RED), ...win(x, 0.5, 1, 1.5)];
      }),
      0,
      0,
      0,
      4.7,
    ),
  );
  // gabled house at its end, timber trim and green shutters
  const GREEN = 0x2f6a4c;
  parts.push(
    box(14.4, 11.6, 13.4, PAINT.white).translate(-36.2, -3, -1.6),
    slab(
      [
        [-7.2, 0],
        [7.2, 0],
        [0, 3],
      ],
      13.4,
      PAINT.white,
    ).translate(-36.2, 8.6, 5.1),
    facets(
      [-1, 1].map((s): V3[] => [
        [-36.2, 12.2, -9.4],
        [-36.2, 12.2, 6.5],
        [-36.2 + s * 8.4, 8.5, 6.5],
        [-36.2 + s * 8.4, 8.5, -9.4],
      ]),
      roof,
    ),
    ...[2.3, 5.4, 8.5].map((y) => box(14.5, 0.25, 0.14, PAINT.ochre).translate(-36.2, y, 5.14)),
    ...[-7.1, 7.1].map((x) => box(0.3, 9.6, 0.16, PAINT.ochre).translate(-36.2 + x, -1, 5.14)),
    ...[-1, 1].map((s) => bar([-36.2, 12, 6.45], [-36.2 + s * 8.35, 8.35, 6.45], 0.18, PAINT.ochre, 4)),
    ...put(
      [
        ...repeat(5, (i) => [
          ...win(i * 2.7 - 5.4, 7, 0.95, 1.5, GREEN),
          ...win(i * 2.7 - 5.4, 4, 0.95, 1.6, GREEN),
          ...win(i * 2.7 - 5.4, 0.7, 0.95, 1.5),
        ]),
        ...win(-1.1, 9.8, 0.8, 1, GREEN),
        ...win(1.1, 9.8, 0.8, 1, GREEN),
      ],
      0,
      -36.2,
      0,
      5.1,
    ),
    box(0.8, 2.4, 0.8, PAINT.brick).translate(-32, 11, -3),
  );
  return model(parts);
}

const repeatV = (n: number, f: (i: number) => V2): V2[] => Array.from({ length: n }, (_, i) => f(i));

/** Water-driven saw of 1896: open gable, wheel under the lean-to, flume on trestles. */
function saege(): THREE.Object3D {
  const plank = 0x5a4330;
  const fresh = 0xb0692f;
  const flume = 0x6f6252;
  const H = 3.3;
  const parts: Geo[] = [
    walls(
      [
        [-2.45, 8.9],
        [-2.45, -8.9],
        [2.45, -8.9],
        [2.45, 8.9],
      ],
      0.3,
      H + 0.5,
      plank,
    ),
    box(5.1, 2.6, 18, PAINT.granite).translate(0, -2.2, 0),
    // gable walls above the eaves
    ...[-8.9, 8.9].map((z) =>
      facets(
        [
          [
            [-2.5, H + 0.4, z],
            [2.5, H + 0.4, z],
            [0, 5.9, z],
          ],
        ],
        plank,
      ),
    ),
    facets(
      [-1, 1].map((s): V3[] => [
        [0, 6.3, -10.2],
        [0, 6.3, 10.2],
        [s * 3.45, 3.3, 10.2],
        [s * 3.45, 3.3, -10.2],
      ]),
      SHINGLE,
    ),
    facets(
      [-1, 1].map((s): V3[] => [
        [0, 6.12, -10.15],
        [0, 6.12, 10.15],
        [s * 3.42, 3.12, 10.15],
        [s * 3.42, 3.12, -10.15],
      ]),
      plank,
    ),
    // gate: dark opening, two open doors of fresh wood, saw bench
    box(2.9, 2.9, 0.1, DARK).translate(0, 0.4, 8.94),
    box(3.3, 0.25, 0.25, fresh).translate(0, 3.3, 8.98),
    ...[-1, 1].flatMap((s) => [
      box(1.5, 2.8, 0.12, fresh)
        .rotateY(-s * 0.35)
        .translate(s * 2.15, 0.4, 9.3),
      box(1.3, 0.14, 0.1, plank)
        .rotateZ(s * 0.9)
        .rotateY(-s * 0.35)
        .translate(s * 2.12, 1.7, 9.42),
    ]),
    box(3.6, 0.2, 2.6, PAINT.silverWood).translate(0.2, 0.3, 10.4),
    ...[-1.3, 1.5].map((x) => box(0.35, 2, 0.35, PAINT.silverWood).translate(x, -1.7, 11.3)),
    ...repeat(3, (i) => bar([-0.7 + i * 0.5, 0.7, 7.4], [-0.7 + i * 0.5, 0.7, 11.2], 0.2, 0xa98a5c, 8)),
    // planks of the long walls
    ...[-1, 1].flatMap((s) =>
      repeat(17, (i) => box(0.06, H, 0.12, 0x47331f).translate(s * 2.47, 0.3, -8.2 + i * 1.02)),
    ),
  ];
  // wheel house on the stream side
  const wz = 4;
  parts.push(
    facets(
      [
        [
          [2.6, 4, 1.5],
          [2.6, 4, 7],
          [5.9, 2.75, 7],
          [5.9, 2.75, 1.5],
        ],
      ],
      SHINGLE,
    ),
    ...[1.8, 6.7].map((z) => box(0.22, 5.2, 0.22, plank).translate(5.5, -2.4, z)),
    bar([5.5, 2.75, 1.8], [5.5, 2.75, 6.7], 0.12, plank, 4),
    box(3.1, 2.5, 0.4, PAINT.granite).translate(4.1, -2.5, 1.7),
    // wheel: 3.4 m, 30 buckets
    ...[3.25, 4.55].flatMap((x) => [
      paint(new THREE.TorusGeometry(1.6, 0.11, 5, 30).rotateY(Math.PI / 2), flume).translate(x, 0.4, wz),
      ...repeat(4, (i) =>
        bar([0, -1.6, 0], [0, 1.6, 0], 0.07, flume, 4)
          .rotateX((i * Math.PI) / 4)
          .translate(x, 0.4, wz),
      ),
    ]),
    ...repeat(30, (i) =>
      box(1.25, 0.34, 0.05, plank)
        .translate(0, 1.38, 0)
        .rotateX((i * Math.PI) / 15)
        .translate(3.9, 0.4, wz),
    ),
    bar([2.4, 0.4, wz], [5.5, 0.4, wz], 0.16, PAINT.darkWood, 8),
  );
  // flume from the pond, its overflow falls beside the wheel
  const line: V2[] = [
    [-1.2, -23],
    [1.5, -17],
    [3.95, -11],
    [3.95, 2.1],
  ];
  const y = 2.3;
  for (let i = 0; i + 1 < line.length; i++) {
    const [x0, z0] = line[i]!;
    const [x1, z1] = line[i + 1]!;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const seg = [
      box(0.9, 0.08, len + 0.3, flume).translate(0, y, 0),
      box(0.08, 0.5, len + 0.3, flume).translate(-0.45, y, 0),
      box(0.08, 0.5, len + 0.3, flume).translate(0.45, y, 0),
      box(0.8, 0.04, len + 0.3, 0x8fb0b8).translate(0, y + 0.3, 0),
    ];
    for (let s = -len / 2 + 1; s < len / 2; s += 2.1)
      seg.push(
        box(1.2, 0.1, 0.14, flume).translate(0, y + 0.52, s),
        box(0.14, y + 3, 0.14, plank).translate(-0.5, -3, s),
        box(0.14, y + 3, 0.14, plank).translate(0.5, -3, s),
      );
    parts.push(...put(seg, Math.atan2(x1 - x0, z1 - z0), (x0 + x1) / 2, 0, (z0 + z1) / 2));
  }
  parts.push(
    ...repeat(5, (i) =>
      box(0.16, 4.1 - (i % 3) * 0.25, 0.12 + (i % 2) * 0.1, i % 2 ? 0xb9cdd2 : 0xd5e0e2).translate(
        4.85 + i * 0.15,
        -1.7,
        7.1 + ((i * 2) % 3) * 0.06,
      ),
    ),
    box(0.9, 0.12, 3, flume).translate(5.15, 2.35, 5.8),
    box(1.3, 0.3, 2.2, 0xb9cdd2).translate(5.5, -1.8, 8.2),
  );
  // shed behind
  parts.push(
    box(4, 5, 5.3, plank).translate(-6.3, -1.4, -11.4),
    gableZ(5.6, 2, 6.8, SHINGLE).translate(-6.3, 3.5, -11.4),
    // stacked boards on the meadow
    ...repeat(4, (i) => box(3.6, 0.24, 4.6, i % 2 ? 0xb89a66 : 0xa5854f).translate(-5.6, -0.6 + i * 0.3, -2)),
  );
  return model(parts);
}

/** Shingled mountain hotel on the pass with its red shutters. */
function scheidegg(): THREE.Object3D {
  const wall = 0x8f857a;
  const roof = 0x67645f;
  const red = 0xa3201a;
  const X = 6.2;
  const F = 10.2; // front towards the road
  const profile: V2[] = [
    [F, 5.6],
    [4, 8.9],
    [-2.9, 6],
    [-2.9, -4],
    [F, -4],
  ];
  const ends = [-X, X].map((x) => facets([profile.map(([z, y]): V3 => [x, y, z])], wall));
  const parts: Geo[] = [
    ...ends,
    box(2 * X, 9.6, 0.1, wall).translate(0, -4, F - 0.05),
    facets(
      [
        [
          [-X - 1, 9.35, 4],
          [X + 1, 9.35, 4],
          [X + 1, 5.35, 11.8],
          [-X - 1, 5.35, 11.8],
        ],
        [
          [-X - 1, 9.35, 4],
          [X + 1, 9.35, 4],
          [X + 1, 6, -3.9],
          [-X - 1, 6, -3.9],
        ],
      ],
      roof,
    ),
    facets(
      [
        [
          [-X - 0.95, 9.1, 4],
          [X + 0.95, 9.1, 4],
          [X + 0.95, 5.1, 11.75],
          [-X - 0.95, 5.1, 11.75],
        ],
      ],
      PAINT.silverWood,
    ),
    ...[-X - 1, X + 1].flatMap((x) => [
      bar([x, 9.2, 4], [x, 5.2, 11.8], 0.16, PAINT.silverWood, 4),
      bar([x, 9.2, 4], [x, 5.9, -3.9], 0.16, PAINT.silverWood, 4),
    ]),
    // low rear part
    box(12.4, 8.6, 5.6, wall).translate(-1.8, -4, -5.6),
    facets(
      [
        [
          [-8.6, 5.7, -2.8],
          [5, 5.7, -2.8],
          [5, 3.4, -9],
          [-8.6, 3.4, -9],
        ],
      ],
      roof,
    ),
    // white basement that shows more and more down the slope
    box(2 * X + 0.16, 4.3, 0.12, PAINT.white).translate(0, -4, F + 0.02),
    box(0.12, 4, F + 2.9, PAINT.white).translate(X + 0.05, -4, (F - 2.9) / 2),
    ...[0.8, 4.4].map((x) => box(1.5, 1.5, 0.12, red).translate(x, -2.5, F + 0.1)),
    box(1, 2.1, 0.12, red).translate(2.7, -3, F + 0.1),
    // board without lettering between the windows
    box(3, 1.1, 0.12, 0xa9a59c).translate(-3.6, 3.6, F + 0.04),
    box(3.2, 0.6, 0.12, 0xa9a59c).translate(4.3, 3.7, F + 0.04),
  ];
  parts.push(
    ...put(
      [
        ...[-4.9, -2.2, 0.5, 2.6, 4.8].flatMap((x) => win(x, 1.6, 1, 1.5, red)),
        ...win(0.6, 4.2, 0.9, 1.4, red),
      ],
      0,
      0,
      0,
      F,
    ),
  );
  // gables: north-east with the entrance, south-west
  const storeys = (flip: number): Geo[] => [
    ...[-4.9, -2.6, -0.2, 2.2, 4.6].flatMap((x) => win(x, 1.6, 0.95, 1.5, red)),
    ...[-4.5, -2.2, 0.2, 2.5].flatMap((x) => win(x * flip, 4.4, 0.95, 1.4, red)),
    ...[-0.9, 0.9].flatMap((x) => win(x, 6.9, 0.8, 1.1, red)),
  ];
  parts.push(
    ...put(storeys(-1), -Math.PI / 2, -X, 0, 4),
    ...put(storeys(1), Math.PI / 2, X, 0, 4),
    box(2.6, 5, 4, PAINT.white).translate(-7.9, -2, -1.2),
    gable(3.6, 1.6, 5.2, roof).translate(-8.1, 2.9, -1.2),
    box(0.12, 2.1, 1.3, DARK).translate(-9.22, 0.1, -1.2),
    // benches on the terrace
    ...repeat(3, (i) => [
      box(0.5, 0.1, 2.2, PAINT.silverWood).translate(-8.4, 0.5, 2.8 + i * 2.8),
      box(0.1, 0.5, 2.2, PAINT.silverWood).translate(-8.1, 0.6, 2.8 + i * 2.8),
      box(0.4, 1, 0.15, DARK).translate(-8.4, -0.5, 2.1 + i * 2.8),
      box(0.4, 1, 0.15, DARK).translate(-8.4, -0.5, 3.5 + i * 2.8),
    ]),
  );
  // side of the rear part
  parts.push(
    ...put(
      [1.6, 3.7].flatMap((x) => win(x, 1.2, 0.95, 1.5, red)),
      Math.PI / 2,
      4.4,
      0,
      -3.3,
    ),
  );
  return model(parts);
}

/** Hotel above Grindelwald; across the forecourt stands the cabin of the old Wetterhorn lift. */
function wetterhorn(): THREE.Object3D {
  const larch = 0xa8713c;
  const old = 0x47301f;
  const roof = 0x5e5b56;
  const parts: Geo[] = [
    // main house
    box(15.4, 6, 13.4, PAINT.white).translate(0.4, -3, 0),
    box(15.6, 5.3, 13.6, larch).translate(0.4, 3, 0),
    slab(
      [
        [-7.8, 0],
        [7.8, 0],
        [0, 3.1],
      ],
      13.6,
      larch,
    ).translate(0.4, 8.2, 6.8),
    facets(
      [-1, 1].map((s): V3[] => [
        [0.4, 11.75, -8],
        [0.4, 11.75, 8.6],
        [0.4 + s * 9.5, 7.85, 8.6],
        [0.4 + s * 9.5, 7.85, -8],
      ]),
      roof,
    ),
    facets(
      [-1, 1].map((s): V3[] => [
        [0.4, 11.5, -7.9],
        [0.4, 11.5, 8.55],
        [0.4 + s * 9.45, 7.6, 8.55],
        [0.4 + s * 9.45, 7.6, -7.9],
      ]),
      0x8a5d33,
    ),
    ...[-1, 1].map((s) => bar([0.4, 11.6, 8.55], [0.4 + s * 9.5, 7.7, 8.55], 0.2, 0x8a5d33, 4)),
    box(0.9, 2.4, 0.9, PAINT.slate).translate(-3, 10, -4),
    // glazed veranda with its flat roof
    box(15.2, 5.3, 3.6, old).translate(0.4, -3, 8.6),
    box(15.8, 0.22, 4.4, PAINT.slate).translate(0.4, 2.35, 8.8),
    ...repeat(8, (i) => box(1.5, 1.4, 0.1, PAINT.glass).translate(-6.2 + i * 1.88, 0.5, 10.42)),
    box(15.2, 0.5, 0.1, PAINT.white).translate(0.4, -0.4, 10.44),
    // board without lettering
    box(5, 0.5, 0.14, 0x5b3517).translate(0.4, 8.35, 6.86),
  ];
  const band = (y: number, list: readonly V2[]): Geo[] =>
    list.flatMap(([x, w]) => [
      box(w + 0.16, 1.36, 0.1, old).translate(x, y - 0.08, 0.02),
      box(w, 1.2, 0.1, 0x49676b).translate(x, y, 0.06),
    ]);
  const wide: V2[] = [
    [-5.6, 1.8],
    [-3.4, 1.4],
    [0, 3.6],
    [3.3, 1.4],
    [5.5, 1.8],
  ];
  parts.push(
    ...put(
      [
        ...band(3.9, wide),
        ...band(6.5, wide),
        ...band(9.1, [
          [-0.8, 1.2],
          [0.8, 1.2],
        ]),
        ...repeat(4, (i) => box(1.1, 0.35, 0.3, 0xa32a4a).translate(-3.4 + i * 2.2, 5.9, 0.25)),
        box(15.7, 0.12, 0.16, 0x8a5d33).translate(0, 5.6, 0),
      ],
      0,
      0.4,
      0,
      6.8,
    ),
    // old chalet on the left
    box(7.6, 5.2, 12.6, PAINT.white).translate(-12.6, -3, -1.4),
    box(7.8, 2.2, 12.8, old).translate(-12.6, 2, -1.4),
    slab(
      [
        [-3.9, 0],
        [3.9, 0],
        [0, 1.35],
      ],
      12.8,
      old,
    ).translate(-12.6, 4.1, 5),
    facets(
      [-1, 1].map((s): V3[] => [
        [-12.6, 5.85, -8.8],
        [-12.6, 5.85, 6.2],
        [-12.6 + s * (s > 0 ? 4.1 : 5.4), s > 0 ? 4.5 : 4.05, 6.2],
        [-12.6 + s * (s > 0 ? 4.1 : 5.4), s > 0 ? 4.5 : 4.05, -8.8],
      ]),
      roof,
    ),
    ...put(
      [
        ...[-2.4, 0, 2.4].flatMap((x) => win(x, 3.1, 1, 1)),
        ...[-2.4, 0, 2.4].flatMap((x) => win(x, 0.9, 1, 1.1)),
      ],
      0,
      -12.6,
      0,
      5,
    ),
    // flat annexe behind
    box(13, 6, 8, PAINT.concrete).translate(-4, -3, -11),
  );
  // closed sunshades and tables in front
  parts.push(
    ...repeat(5, (i) => [
      bar([-6 + i * 3.2, -1.5, 12.6], [-6 + i * 3.2, 0.3, 12.6], 0.05, PAINT.steel, 5),
      column(0.24, 0.05, 2, 0x25478c, 6).translate(-6 + i * 3.2, 0.2, 12.6),
      box(1.1, 0.08, 0.8, PAINT.steel).translate(-4.9 + i * 3.2, -0.1, 12.6),
      box(0.1, 1.3, 0.1, PAINT.steel).translate(-4.9 + i * 3.2, -1.4, 12.6),
    ]),
  );
  parts.push(...put(liftCabin(), 2.48, 29.5, 2.2, 40));
  return model(parts);
}

/** Red cabin with its running gear. */
function liftCabin(): Geo[] {
  const red = 0xa52018;
  const L = 3.2;
  const W = 1.9;
  const out: Geo[] = [
    box(L + 0.6, 1.3, W + 0.6, PAINT.concrete).translate(0, -1.1, 0),
    box(L, 2.2, W, red).translate(0, 0.35, 0),
    box(L + 0.1, 0.14, W + 0.1, DARK).translate(0, 0.28, 0),
    box(L + 0.3, 0.14, W + 0.3, 0x5c1612).translate(0, 2.55, 0),
    // railing on the roof
    ...[2.95, 3.25].flatMap((y) => [
      ...[-1, 1].map((s) => bar([-L / 2, y, (s * W) / 2], [L / 2, y, (s * W) / 2], 0.03, PAINT.steel, 4)),
      ...[-1, 1].map((s) => bar([(s * L) / 2, y, -W / 2], [(s * L) / 2, y, W / 2], 0.03, PAINT.steel, 4)),
    ]),
    ...[-1, 0, 1].flatMap((i) =>
      [-1, 1].map((s) =>
        bar([(i * L) / 2, 2.6, (s * W) / 2], [(i * L) / 2, 3.25, (s * W) / 2], 0.03, PAINT.steel, 4),
      ),
    ),
    // hanger and the wheels for the two carrying ropes, one above the other
    box(0.24, 2.6, 0.2, DARK).translate(0, 2.6, 0),
    box(1.9, 0.16, 0.18, DARK).translate(0, 3.9, 0),
    box(1.9, 0.16, 0.18, DARK).translate(0, 4.9, 0),
  ];
  for (const y of [4, 5])
    for (const x of [-0.75, 0.75])
      out.push(
        column(0.27, 0.27, 0.12, PAINT.steel, 12)
          .rotateX(Math.PI / 2)
          .translate(x, y + 0.2, 0.1),
      );
  for (const s of [0, Math.PI])
    out.push(
      ...put(
        [
          ...[-0.95, 0.95].flatMap((x) => [
            box(0.86, 0.96, 0.06, PAINT.white).translate(x, 1.27, 0),
            box(0.7, 0.8, 0.08, PAINT.glass).translate(x, 1.35, 0.02),
          ]),
          ...repeat(7, (i) => box(0.04, 2, 0.04, 0x7c1510).translate(-1.5 + i * 0.5, 0.4, 0.01)),
        ],
        s,
        0,
        0,
        s ? -W / 2 : W / 2,
      ),
    );
  return out;
}

/** Village church with polygonal choir; the slender tower stands on its south side. */
function dorfkirche(): THREE.Object3D {
  const hall: V2[] = [
    [12.8, 7.7],
    [-10.5, 7.7],
    [-14, 4.2],
    [-14, -1.2],
    [-10.3, -5],
    [12.8, -5],
  ];
  const e = 7;
  const [a, b, c, d, f, g] = hall.map(([x, z]): V3 => [
    x + Math.sign(x) * 0.9,
    e,
    z > 1 ? z + 0.9 : z < -2 ? z - 0.9 : z,
  ]) as [V3, V3, V3, V3, V3, V3];
  const P: V3 = [10.6, 12.9, 1.4];
  const Q: V3 = [-9.2, 12.9, 1.4];
  const parts: Geo[] = [
    walls(hall, -3, e + 0.3, PAINT.white),
    facets(
      [
        [a, b, Q, P],
        [b, c, Q],
        [c, d, Q],
        [d, f, Q],
        [f, g, P, Q],
        [g, a, P],
      ],
      BROWN_ROOF,
    ),
    facets([[a, b, c, d, f, g]], 0x6b5644),
    walls(
      hall.map(([x, z]): V2 => [x * 1.006, z + Math.sign(z) * 0.06]),
      -3,
      0.6,
      PAINT.granite,
    ),
    // west door
    ...put(
      [
        arch(2.3, 3.5, PAINT.sandstone, 0.12),
        arch(1.8, 3.2, PAINT.darkWood, 0.18),
        ...[-4, 4].map((x) => arch(1.3, 3, PAINT.glass, 0.1).translate(x, 1.8, 0)),
      ],
      Math.PI / 2,
      12.85,
      0,
      1.35,
    ),
  ];
  const row = (xs: readonly number[]): Geo[] =>
    xs.flatMap((x) => [
      arch(1.9, 4.2, PAINT.sandstone, 0.08).translate(x, 1.6, 0),
      arch(1.5, 3.8, PAINT.glass, 0.13).translate(x, 1.8, 0),
      box(0.08, 3.6, 0.16, PAINT.white).translate(x, 1.8, 0.05),
    ]);
  parts.push(...put(row([-7.6, -2.7, 2.2, 7.1, 10.4].slice(0, 4)), 0, 1.2, 0, 7.7));
  parts.push(...put(row([-10.2, -5.6, -1]), Math.PI, 0, 0, -5));
  // tower
  const W = 5.5;
  const H = 19.9;
  const t: Geo[] = [
    box(W, H + 3, W, PAINT.white).translate(0, -3, 0),
    box(W + 0.16, 3.8, W + 0.16, PAINT.granite).translate(0, -3, 0),
    box(W + 0.24, 0.25, W + 0.24, PAINT.sandstone).translate(0, 13.6, 0),
    // four small gables and the spire
    gable(W + 0.9, 2.5, W + 0.9, BROWN_ROOF).translate(0, H, 0),
    gableZ(W + 0.86, 2.46, W + 0.86, BROWN_ROOF).translate(0, H, 0),
    column(2.3, 0.06, 9, BROWN_ROOF, 8)
      .rotateY(Math.PI / 8)
      .translate(0, H + 1.4, 0),
    bar([0, H + 10.2, 0], [0, H + 12, 0], 0.06, PAINT.gold),
    column(0.22, 0.22, 0.4, PAINT.gold, 8).translate(0, H + 10.5, 0),
    box(0.7, 0.1, 0.1, PAINT.gold).translate(0, H + 11.5, 0),
  ];
  for (let k = 0; k < 4; k++) {
    const r = (k * Math.PI) / 2;
    const hand = (len: number, turn: number): Geo =>
      box(0.1, len, 0.05, PAINT.gold).rotateZ(turn).translate(0, 18.1, 0.16);
    t.push(
      ...put(
        [
          column(1.15, 1.15, 0.1, DARK, 24)
            .rotateX(Math.PI / 2)
            .translate(0, 18.1, 0),
          ...repeat(12, (i) =>
            box(0.1, 0.24, 0.05, PAINT.gold)
              .translate(0, 0.78, 0)
              .rotateZ((i * Math.PI) / 6)
              .translate(0, 18.1, 0.11),
          ),
          hand(0.6, -1),
          hand(0.95, 0.5),
          ...[-0.75, 0.75].flatMap((x) => [
            arch(1.15, 2.4, PAINT.sandstone, 0.07).translate(x, 14.1, 0),
            arch(0.85, 2.15, DARK, 0.12).translate(x, 14.2, 0),
          ]),
        ],
        r,
        (Math.sin(r) * W) / 2,
        0,
        (Math.cos(r) * W) / 2,
      ),
    );
    // white wall inside each gable
    t.push(
      ...put(
        [
          facets(
            [
              [
                [-W / 2, H, 0],
                [W / 2, H, 0],
                [0, H + 2.05, 0],
              ],
            ],
            PAINT.white,
          ),
        ],
        r,
        Math.sin(r) * (W / 2 + 0.5),
        0,
        Math.cos(r) * (W / 2 + 0.5),
      ),
    );
  }
  parts.push(...put(t, 0, -3.6, -0.3, -7.3));
  return model(parts);
}

export const LANDMARKS: RouteLandmark[] = [
  {
    name: 'Michaelskirche Meiringen',
    e: 2657369.5,
    n: 1175656.5,
    facing: 204.7,
    replaceM: 26,
    clearM: 122,
    build: michaelskirche,
  },
  {
    name: 'Hotel Rosenlaui',
    e: 2654685,
    n: 1170135.2,
    facing: 131.9,
    replaceM: 37,
    clearM: 37,
    build: rosenlaui,
  },
  {
    name: 'Säge Schwarzwaldalp',
    e: 2653192.3,
    n: 1169731.3,
    facing: 165.7,
    replaceM: 13,
    clearM: 50,
    build: saege,
  },
  {
    name: 'Berghotel Grosse Scheidegg',
    e: 2650782.6,
    n: 1167361.3,
    facing: 320,
    replaceM: 19,
    clearM: 19,
    build: scheidegg,
  },
  {
    name: 'Hotel Wetterhorn und Kabine des Wetterhornaufzugs',
    e: 2648410.8,
    n: 1164754,
    facing: 142,
    replaceM: 13,
    clearM: 19,
    build: wetterhorn,
  },
  {
    name: 'Dorfkirche Grindelwald',
    e: 2646496,
    n: 1163908,
    facing: 348.6,
    replaceM: 10,
    clearM: 20,
    build: dorfkirche,
  },
];
