/**
 * Landmarks of the Lavaux route. Plans, heights and orientations follow the survey of the federal height model;
 * every building stands in its own frame: +z is the side towards the road, +x is to the right when looking at it.
 */
import * as THREE from 'three';
import { bar, box, column, gable, hip, model, PAINT, paint, repeat, slab, turned } from './kit';
import type { RouteLandmark } from './types';

type Geo = THREE.BufferGeometry;
type P3 = readonly [number, number, number];

const TILE = 0xa35c3e;
const OLD_TILE = 0x8a6a50;
const RUBBLE = 0xa39b88;
const DARK_RUBBLE = 0x8d8572;
const FRAME = 0xd6d2c6;
const HOLE = 0x23211f;
const SHUTTER = 0x5a2a22;
const ZINC = 0x9ba3a9;

/** Box from corner to corner. */
const block = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c: number): Geo =>
  box(x1 - x0, y1 - y0, z1 - z0, c).translate((x0 + x1) / 2, y0, (z0 + z1) / 2);

/** Flat faces (triangles or convex polygons), for roofs that are no plain gable or hip. */
function faces(c: number, ...polys: readonly (readonly P3[])[]): Geo {
  const v: number[] = [];
  for (const p of polys) for (let i = 1; i + 1 < p.length; i++) v.push(...p[0]!, ...p[i]!, ...p[i + 1]!);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  return paint(g, c);
}

/** Walls around a plan of [x, z, height of the top], all from the same base. */
const walls = (plan: readonly P3[], base: number, c: number): Geo =>
  faces(
    c,
    ...plan.map(([x, z, h], i): P3[] => {
      const [x1, z1, h1] = plan[(i + 1) % plan.length]!;
      return [
        [x, base, z],
        [x1, base, z1],
        [x1, h1, z1],
        [x, h, z],
      ];
    }),
  );

/** Moves something made for a front at z = 0 onto a side of a body: 0 front, 1 right, 2 back, 3 left. */
const onSide = (g: Geo, side: number, dist: number, along = 0, y = 0): Geo =>
  g.translate(along, y, dist).rotateY((side * Math.PI) / 2);

/** Outline of a pointed window, foot in the middle at 0/0. */
function arch(w: number, h: number): [number, number][] {
  const r = w; // two arcs, each around the foot of the other
  const spring = h - (r * Math.sqrt(3)) / 2;
  const out: [number, number][] = [
    [-w / 2, 0],
    [w / 2, 0],
  ];
  for (let i = 0; i <= 5; i++) {
    const a = (i / 5) * (Math.PI / 3);
    out.push([-w / 2 + r * Math.cos(a), spring + r * Math.sin(a)]);
  }
  for (let i = 4; i >= 0; i--) {
    const a = (i / 5) * (Math.PI / 3);
    out.push([w / 2 - r * Math.cos(a), spring + r * Math.sin(a)]);
  }
  return out;
}

/** Pointed window with its stone frame; the wall is at z = 0. */
const lancet = (w: number, h: number, frame: number): Geo[] => [
  slab(arch(w + 0.45, h + 0.4), 0.16, frame).translate(0, -0.15, 0.06),
  slab(arch(w, h), 0.16, HOLE).translate(0, 0, 0.11),
];

/** Window with a stone frame and a cross or a single bar; the wall is at z = 0. */
const crossWindow = (w: number, h: number): Geo[] => [
  box(w + 0.5, h + 0.5, 0.16, FRAME).translate(0, -0.25, 0),
  box(w, h, 0.16, PAINT.glass).translate(0, 0, 0.06),
  box(0.14, h, 0.16, FRAME).translate(0, 0, 0.11),
  box(w, 0.14, 0.16, FRAME).translate(0, h * 0.55, 0.11),
];

/** Single stones that show in a rubble wall of w × h (middle of its foot at 0/0), lighter and darker in turn. */
const stones = (n: number, w: number, h: number, colours: readonly number[]): Geo[] =>
  repeat(n, (i) => {
    const sw = 0.5 + ((i * 7) % 5) * 0.14;
    const x = (((i + 1) * 0.618) % 1) * (w - sw) - (w - sw) / 2;
    const y = (((i + 1) * 0.3247) % 1) * (h - 0.4);
    return box(sw, 0.26 + ((i * 3) % 4) * 0.05, 0.1, colours[i % colours.length]!).translate(x, y, 0);
  });

/** Villette: white tower under a stone spire with four corner turrets. Origin: middle of the tower. */
function villette(): THREE.Mesh {
  const stone = 0x8f8a7c;
  const [w, d, top] = [6.6, 6.2, 13.2];
  const p: Geo[] = [
    box(w, top + 4, d, PAINT.white).translate(0, -4, 0),
    box(w + 0.3, 0.3, d + 0.3, FRAME).translate(0, 7.9, 0),
    box(w + 0.7, 0.45, d + 0.7, PAINT.white).translate(0, top, 0),
    column(2.95, 2.75, 1.3, stone, 8)
      .rotateY(Math.PI / 8)
      .translate(0, top + 0.4, 0),
    column(2.75, 0.14, 11.3, stone, 8)
      .rotateY(Math.PI / 8)
      .translate(0, top + 1.7, 0),
    column(0.2, 0.2, 0.3, stone, 8).translate(0, top + 12.9, 0),
    bar([0, top + 13, 0], [0, top + 14.3, 0], 0.05, PAINT.steel),
    bar([-0.4, top + 13.9, 0], [0.4, top + 13.9, 0], 0.05, PAINT.steel),
    // nave with the porch at its west end
    block(-17.4, -3.2, -4, 4.3, -5.3, 4.9, PAINT.white),
    faces(
      OLD_TILE,
      [
        [-17.9, 3.9, 5.5],
        [-3.2, 3.9, 5.5],
        [-3.2, 8.8, -0.2],
        [-17.9, 8.8, -0.2],
      ],
      [
        [-17.9, 3.9, -5.9],
        [-3.2, 3.9, -5.9],
        [-3.2, 8.8, -0.2],
        [-17.9, 8.8, -0.2],
      ],
    ),
    faces(PAINT.white, [
      [-17.4, 4.2, 4.9],
      [-17.4, 4.2, -5.3],
      [-17.4, 8.65, -0.2],
    ]),
    faces(TILE, [
      [-20.4, 2.5, 2.8],
      [-20.4, 2.5, -3.2],
      [-17.4, 3.9, -3.2],
      [-17.4, 3.9, 2.8],
    ]),
    bar([-20, -2, 2.4], [-20, 2.6, 2.4], 0.14, PAINT.wood),
    bar([-20, -2, -2.8], [-20, 2.6, -2.8], 0.14, PAINT.wood),
    // choir behind the tower
    block(3.2, 7.9, -4, 3.5, -4.2, 3.4, PAINT.white),
    faces(
      TILE,
      [
        [3.3, 5, 3.9],
        [8.4, 3.4, 3.9],
        [8.4, 3.4, -4.7],
        [3.3, 5, -4.7],
      ],
      [
        [3.3, 5, 3.4],
        [7.9, 3.5, 3.4],
        [3.3, 3.4, 3.4],
      ],
    ),
  ];
  for (let s = 0; s < 4; s++) {
    const dist = (s % 2 ? w : d) / 2;
    // belfry window with two lights, and a dormer at the foot of the spire
    p.push(
      onSide(slab(arch(2.3, 3.7), 0.16, 0xa9805f).translate(0, 0, 0.05), s, dist, 0, 8.6),
      onSide(slab(arch(1.7, 3.2), 0.16, HOLE).translate(0, 0, 0.1), s, dist, 0, 8.75),
      onSide(box(0.18, 2.2, 0.16, FRAME), s, dist + 0.08, 0, 8.75),
      onSide(
        turned(
          [
            [0.28, -0.05],
            [0.42, -0.05],
            [0.42, 0.05],
            [0.28, 0.05],
            [0.28, -0.05],
          ],
          FRAME,
          12,
        ).rotateX(Math.PI / 2),
        s,
        dist + 0.12,
        0,
        11.25,
      ),
      onSide(slab(arch(0.95, 2), 0.7, stone), s, 2.95, 0, top + 0.45),
      onSide(slab(arch(0.5, 1.4), 0.1, HOLE), s, 3.03, 0, top + 0.6),
    );
    const [cx, cz] = [s < 2 ? 1 : -1, s % 3 ? -1 : 1];
    p.push(
      box(0.95, 1.1, 0.95, PAINT.white).translate(cx * (w / 2 - 0.35), top + 0.4, cz * (d / 2 - 0.35)),
      hip(1.1, 1.7, 1.1, 0, stone).translate(cx * (w / 2 - 0.35), top + 1.5, cz * (d / 2 - 0.35)),
    );
  }
  p.push(...repeat(3, (i) => lancet(1, 2.3, FRAME).map((g) => g.translate(-14.8 + i * 4.3, 0.7, 4.9))));
  return model(p);
}

/** Tour de Marsens: square tower house whose battlements climb with the slope. Origin: middle of the tower. */
function marsens(): THREE.Mesh {
  const [X, Z, T] = [5.3, 5.45, 0.75];
  const p: Geo[] = [
    block(-X, X, -11, 11, -Z, Z, RUBBLE),
    // roof behind the battlements, falling towards the valley
    faces(OLD_TILE, [
      [-X + 0.2, 14.8, -Z + 0.3],
      [X - 0.2, 14.8, -Z + 0.3],
      [X - 0.2, 11.2, Z + 0.35],
      [-X + 0.2, 11.2, Z + 0.35],
    ]),
    block(-X, X, 10.75, 11.05, Z, Z + 0.3, FRAME),
  ];
  const merlon = 1.35;
  const step = (2 * Z - merlon) / 4;
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -X : X - T;
    for (let i = 0; i < 5; i++) {
      const z = -Z + i * step;
      const top = 17.2 - i * 0.9;
      p.push(block(x0, x0 + T, 11, top, z, z + merlon, RUBBLE));
      p.push(block(x0 - 0.08, x0 + T + 0.08, top, top + 0.16, z - 0.06, z + merlon + 0.06, FRAME));
      if (i < 4) p.push(block(x0, x0 + T, 11, top - 1.9, z + merlon, z + step, RUBBLE));
    }
  }
  const inner = 2 * (X - T);
  const gap = (inner - 3 * merlon) / 4;
  for (let i = 0; i < 3; i++) {
    const x = -X + T + gap + i * (merlon + gap);
    p.push(block(x, x + merlon, 15.3, 17.2, -Z, -Z + T, RUBBLE));
    p.push(block(x - 0.06, x + merlon + 0.06, 17.2, 17.36, -Z - 0.08, -Z + T + 0.08, FRAME));
    p.push(block(x, x + merlon, 11.3, 13.2, Z - T, Z, RUBBLE));
    p.push(block(x - 0.06, x + merlon + 0.06, 13.2, 13.36, Z - T - 0.08, Z + 0.08, FRAME));
  }
  p.push(
    block(-X + T, X - T, 11, 15.3, -Z, -Z + T, RUBBLE),
    block(-X + T, X - T, 11, 11.5, Z - T, Z - 0.05, RUBBLE),
    // what is left of the corner turret
    turned(
      [
        [0.05, 11.9],
        [1.05, 13.4],
        [1.05, 15.6],
        [0.7, 15.6],
      ],
      FRAME,
      14,
    ).translate(X, 0, -Z),
    bar([X - 1.4, 14, -Z + 1.4], [X - 1.4, 20.5, -Z + 1.4], 0.06, PAINT.steel),
  );
  for (let s = 0; s < 4; s++)
    for (const g of stones(s === 2 ? 0 : 60, 10.3, 15.5, [0xb3ab98, 0x8f8774, 0xa9a08c]))
      p.push(onSide(g, s, (s % 2 ? X : Z) - 0.01, 0, -5));
  // valley side: cross windows above, small arched ones below
  for (const [x, y] of [
    [-0.3, 7.2],
    [-1.9, 2.9],
    [1.8, 2.9],
  ] as const)
    p.push(...crossWindow(1.35, 1.9).map((g) => onSide(g, 0, Z, x, y)));
  for (const x of [-1.4, 2.1]) p.push(...lancet(0.65, 1.6, FRAME).map((g) => onSide(g, 0, Z, x, -1.7)));
  for (const x of [-2.6, 0.6, 3.2]) p.push(onSide(box(0.18, 0.9, 0.1, HOLE), 0, Z, x, -3.8));
  // east side
  for (const [a, y] of [
    [-2.2, 4.3],
    [2.6, 5.6],
  ] as const)
    p.push(...lancet(0.7, 2, FRAME).map((g) => onSide(g, 1, X, a, y)));
  p.push(...crossWindow(0.9, 1.3).map((g) => onSide(g, 1, X, 0.4, 1.4)));
  // west side
  for (const [a, y] of [
    [-1.8, 6],
    [1.9, 2.5],
  ] as const)
    p.push(onSide(box(0.3, 1.3, 0.1, HOLE), 3, X, a, y));
  // dwelling built against the back
  p.push(
    block(-7.3, 6.2, -5, 7.6, -16.2, -Z, PAINT.plaster),
    faces(
      TILE,
      [
        [-7.9, 7.4, -16.7],
        [-7.9, 7.4, -Z],
        [-0.8, 11.8, -Z],
        [-0.8, 11.8, -16.7],
      ],
      [
        [6.8, 7.4, -16.7],
        [6.8, 7.4, -Z],
        [-0.8, 11.8, -Z],
        [-0.8, 11.8, -16.7],
      ],
    ),
    ...[-16.2, -Z - 0.02].map((z) =>
      faces(PAINT.plaster, [
        [-7.3, 7.5, z],
        [6.2, 7.5, z],
        [-0.8, 11.65, z],
      ]),
    ),
    ...repeat(2, (i) => [
      box(1.3, 1.5, 1.8, PAINT.plaster).translate(3.9, 8.7, -11 + i * 3),
      gable(2.4, 0.7, 2.1, TILE).translate(3.9, 10.2, -11 + i * 3),
    ]),
    ...repeat(2, (i) => onSide(box(0.9, 1.2, 0.1, PAINT.glass), 1, 6.2, 8.4 + i * 4, 4.9)),
    ...repeat(2, (i) => onSide(box(0.9, 1.2, 0.1, PAINT.glass), 3, 7.3, -8.4 - i * 4, 4.6)),
  );
  return model(p);
}

/** St-Saphorin: the saddleback tower with its big open arches, and the church. Origin: beside the tower. */
function saintSaphorin(): THREE.Mesh {
  const stone = 0x958b78;
  const light = 0xb9ac92;
  const roof = 0x93826a;
  const H = 3.85;
  const t: Geo[] = [
    block(-H, H, -9, 15.5, -H, H, stone),
    block(-H - 0.15, H + 0.15, 15.3, 15.62, -H - 0.15, H + 0.15, light),
    block(-H - 0.2, H + 0.2, 21.3, 21.65, -H - 0.2, H + 0.2, light),
    gable(2 * H, 2.3, 2 * H, stone).translate(0, 21.6, 0),
    bar([0, 23.9, 0], [0, 27.5, 0], 0.05, PAINT.steel),
    // bells in the open storey
    ...[-1.2, 1.2].map((x) =>
      turned(
        [
          [0.85, 17],
          [0.62, 17.4],
          [0.5, 18.1],
          [0.3, 18.4],
          [0, 18.45],
        ],
        0x6d5a33,
        12,
      ).translate(x, 0, 0),
    ),
    bar([-3, 18.6, 0], [3, 18.6, 0], 0.18, PAINT.darkWood),
  ];
  for (const s of [-1, 1])
    t.push(
      faces(
        roof,
        ...[0, 0.28].map((up): P3[] => [
          [-H - 0.4, 21.5 + up, s * (H + 0.45)],
          [H + 0.4, 21.5 + up, s * (H + 0.45)],
          [H + 0.4, 24.05 + up, 0],
          [-H - 0.4, 24.05 + up, 0],
        ]),
        ...[-1, 1].map((e): P3[] => [
          [e * (H + 0.4), 21.5, s * (H + 0.45)],
          [e * (H + 0.4), 21.78, s * (H + 0.45)],
          [e * (H + 0.4), 24.33, 0],
          [e * (H + 0.4), 24.05, 0],
        ]),
      ),
    );
  const hole = arch(2.4, 4.3).map(([x, y]): [number, number] => [x, y + 0.45]);
  for (let s = 0; s < 4; s++) {
    const half = s % 2 ? H - 0.9 : H;
    const wall: [number, number][] = [
      [-half, 0],
      [half, 0],
      [half, 5.8],
      [-half, 5.8],
    ];
    const ring = arch(3, 4.75).map(([x, y]): [number, number] => [x, y + 0.45]);
    t.push(
      onSide(slab(wall, 0.9, stone, [hole]), s, H, 0, 15.55),
      onSide(slab(ring, 0.22, light, [hole]), s, H + 0.14, 0, 15.56),
      // wooden parapet and the string course left and right of the arch
      onSide(box(2.4, 0.9, 0.12, PAINT.wood), s, H - 0.35, 0, 16),
      ...[-1, 1].map((e) => onSide(box(2.35, 0.2, 0.24, light), s, H, e * 2.72, 18.4)),
    );
  }
  for (let s = 0; s < 4; s++)
    for (const g of stones(45, 2 * H - 0.2, 13.5, [0xa59b86, 0x82796a, 0x9a8f79]))
      t.push(onSide(g, s, H - 0.01, 0, 1.5));
  // clock towards the village
  t.push(
    onSide(column(1.1, 1.1, 0.12, 0x2b2c30, 28).rotateX(Math.PI / 2), 0, H, 0, 13.4),
    onSide(column(0.68, 0.68, 0.12, 0xbda877, 24).rotateX(Math.PI / 2), 0, H + 0.06, 0, 13.4),
    onSide(bar([0, 0, 0], [0.3, 0.68, 0], 0.05, PAINT.gold), 0, H + 0.24, 0, 13.4),
    onSide(bar([0, 0, 0], [-0.45, 0.2, 0], 0.06, PAINT.gold), 0, H + 0.24, 0, 13.4),
    ...[0, 1, 3].flatMap((s) => [
      onSide(box(0.35, 1.2, 0.1, HOLE), s, H, 0, 8.5),
      onSide(box(2 * H + 0.3, 0.25, 0.3, light), s, H, 0, 6.8),
    ]),
  );
  // church: [x, z, height of the wall]
  const R1: P3 = [4.5, 12.3, 6.8];
  const R2: P3 = [16.5, 12.3, 6.8];
  const eaves: P3[] = [
    [-4, 4.8, 15.1],
    [19.9, 4.8, 15.1],
    [21.9, 8.1, 9.8],
    [21.9, 8.1, 3.7],
    [19.9, 5.3, -2.9],
    [3.9, 5.3, -2.9],
  ];
  const [A, B, C, D, E, F] = eaves as [P3, P3, P3, P3, P3, P3];
  const W: P3 = [-4, 6.8, 3.9];
  t.push(
    walls(
      [
        [-3.4, 14.6, 5.1],
        [19.5, 14.6, 5.1],
        [21.4, 9.6, 8.2],
        [21.4, 3.9, 8.2],
        [19.5, -2.4, 5.6],
        [3.8, -2.4, 5.6],
        [3.8, 3.8, 9.9],
        [-3.4, 3.8, 6.9],
      ],
      -9,
      light,
    ),
    faces(
      roof,
      [A, B, R2, R1],
      [B, C, R2],
      [C, D, R2],
      [D, E, R2],
      [E, F, R1, R2],
      [A, R1, W],
      [W, R1, [3.9, 10, 3.9]],
    ),
    ...repeat(4, (i) => block(-3.3 + i * 7.4, -2.5 + i * 7.4, -9, 2.6, 14.6, 15.7, light)),
    ...repeat(3, (i) => lancet(1.7, 4.4, 0xcbbfa6).map((g) => g.translate(0.8 + i * 7.4, -1.6, 14.6))),
  );
  // the two houses that lean on the tower, no higher than they are: the tower has to show above them
  const house = 0xcfc4ab;
  const pitch = (x: number, z: number, up = 0): P3 => [x, 11.5 - z * 0.52 + up, z];
  t.push(
    walls(
      [
        [-20.6, -9.9, 16.4],
        [1.2, -9.9, 16.4],
        [1.2, -4, 13.4],
        [-4, -4, 13.4],
        [-4, 0.6, 11],
        [-20.6, 0.6, 11],
      ],
      -6,
      house,
    ),
    faces(
      OLD_TILE,
      [pitch(-21.1, 1.2), pitch(-3.95, 1.2), pitch(-3.95, -10.2), pitch(-21.1, -10.2)],
      [pitch(-3.95, -3.95), pitch(1.6, -3.95), pitch(1.6, -10.2), pitch(-3.95, -10.2)],
    ),
    block(-16.9, 0.8, -4, 13.3, -21.6, -9.9, house),
    gable(12.3, 5.5, 18.9, OLD_TILE)
      .rotateY(Math.PI / 2)
      .translate(-8.1, 13.2, -15.9),
    ...[-9.85, -21.65].map((z) =>
      faces(house, [
        [-16.9, 13.4, z],
        [0.8, 13.4, z],
        [-8.1, 18.5, z],
      ]),
    ),
    ...repeat(5, (i) =>
      [2.2, 5.4, 8.5].flatMap((y) => [
        box(1, 1.6, 0.1, PAINT.glass).translate(-18.6 + i * 3.2, y, 0.63),
        ...[-1, 1].map((e) =>
          box(0.5, 1.7, 0.12, PAINT.green).translate(-18.6 + i * 3.2 + e * 0.78, y, 0.63),
        ),
      ]),
    ),
    ...repeat(3, (i) =>
      [5.4, 8.5].map((y) => onSide(box(1, 1.6, 0.1, PAINT.glass), 3, 20.6, -7.5 + i * 3, y)),
    ),
    ...repeat(3, (i) =>
      [6.6, 9.8].map((y) => onSide(box(1, 1.6, 0.1, PAINT.glass), 3, 16.9, -19.5 + i * 3.4, y)),
    ),
    box(0.9, 2.2, 0.8, PAINT.brick).translate(-8.1, 17.8, -13),
  );
  return model(t.map((g) => g.translate(-1.1, 0, -0.35)));
}

/** Chexbres: neo-Gothic church of 1888, slender tower with copper gablets and a slate spire. Origin: the tower. */
function chexbres(): THREE.Mesh {
  const slate = 0x5d5f61;
  const copper = 0x6c9484;
  const stone = 0xbdb39c;
  const T = 2.05;
  const plan: [number, number][] = [
    [-1.6, 6.5],
    [21, 6.5],
    [24.5, 2.7],
    [24.5, -2.6],
    [21, -6.5],
    [-1.6, -6.5],
  ];
  const L: P3 = [-1.9, 14.1, 0];
  const R: P3 = [19, 14.1, 0];
  const e = (x: number, z: number): P3 => [x, 6.7, z];
  const p: Geo[] = [
    walls(
      plan.map(([x, z]): P3 => [x, z, 7]),
      -3,
      PAINT.white,
    ),
    faces(PAINT.white, [
      [-1.6, 6.9, 6.5],
      [-1.6, 6.9, -6.5],
      [-1.6, 13.95, 0],
    ]),
    faces(
      slate,
      [e(-1.9, 7), e(21.2, 7), R, L],
      [e(-1.9, -7), e(21.2, -7), R, L],
      [e(21.2, 7), e(25, 2.9), R],
      [e(25, 2.9), e(25, -2.8), R],
      [e(25, -2.8), e(21.2, -7), R],
    ),
    block(-2, 21.2, 0, 0.9, -6.65, 6.65, stone),
    // tower
    box(2 * T, 20.3, 2 * T, PAINT.white).translate(0, -3, 0),
    box(2 * T + 0.3, 0.3, 2 * T + 0.3, stone).translate(0, 11.9, 0),
    box(2 * T + 0.45, 0.35, 2 * T + 0.45, copper).translate(0, 17.2, 0),
    column(2.15, 0.07, 10.9, slate, 8)
      .rotateY(Math.PI / 8)
      .translate(0, 17.5, 0),
    turned(
      [
        [0.07, 28],
        [0.25, 28.3],
        [0.07, 28.6],
        [0.04, 29.8],
      ],
      copper,
      8,
    ),
  ];
  for (let s = 0; s < 4; s++) {
    p.push(
      ...lancet(1.15, 3.9, stone).map((g) => onSide(g, s, T, 0, 12.7)),
      onSide(box(0.12, 2.9, 0.14, stone), s, T + 0.1, 0, 12.7),
      onSide(
        slab(
          [
            [-1.35, 0],
            [1.35, 0],
            [0, 2.5],
          ],
          1.2,
          copper,
        ),
        s,
        T + 0.1,
        0,
        17.5,
      ),
      onSide(slab(arch(0.7, 1.2), 0.1, HOLE), s, T + 0.17, 0, 17.65),
    );
    const [cx, cz] = [s < 2 ? T - 0.1 : 0.1 - T, s % 3 ? 0.1 - T : T - 0.1];
    p.push(
      box(0.55, 1.5, 0.55, copper).translate(cx, 17.5, cz),
      hip(0.7, 1.6, 0.7, 0, copper).translate(cx, 19, cz),
      // stone edges of the shaft
      box(0.5, 20.2, 0.5, stone).translate(cx, -3, cz),
    );
  }
  for (const s of [-1, 1])
    for (let i = 0; i < 6; i++) {
      const x = -1.2 + i * 4.4;
      p.push(block(x - 0.35, x + 0.35, -3, 5.2, s > 0 ? 6.5 : -7.4, s > 0 ? 7.4 : -6.5, PAINT.white));
      p.push(block(x - 0.42, x + 0.42, 5.2, 5.4, s > 0 ? 6.5 : -7.5, s > 0 ? 7.5 : -6.5, stone));
      if (i < 5)
        p.push(
          ...lancet(1.2, 3.6, stone).map((g) =>
            onSide(g, s > 0 ? 0 : 2, 6.5, s > 0 ? x + 2.2 : -x - 2.2, 1.9),
          ),
        );
    }
  p.push(...lancet(1.6, 3, stone).map((g) => onSide(g, 3, T, 0, 0.2)));
  return model(p);
}

/** Château de Glérolles on its rock in the lake: long house, the lowered keep and the round tower. */
function glerolles(): THREE.Mesh {
  const wall = 0xcbbfa6;
  const shut = (x: number, y: number): Geo[] => [
    box(1.25, 1.95, 0.1, FRAME).translate(x, y - 0.12, 14.7),
    box(0.95, 1.65, 0.1, PAINT.glass).translate(x, y, 14.76),
    ...[-1, 1].map((e) => box(0.5, 1.75, 0.12, SHUTTER).translate(x + e * 0.82, y - 0.02, 14.72)),
  ];
  const e = (x: number, z: number): P3 => [x, 12.2, z];
  const L: P3 = [-8, 17.4, 8.4];
  const R: P3 = [18.5, 17.4, 8.4];
  const turn = 1.015;
  const keep = (g: Geo): Geo => g.rotateY(turn).translate(28.5, 0, 8.6);
  const chimney = (x: number, z: number, y0: number, y1: number): Geo[] => [
    box(0.8, y1 - y0, 0.7, PAINT.plaster).translate(x, y0, z),
    box(1, 0.25, 0.9, TILE).translate(x, y1, z),
  ];
  const p: Geo[] = [
    // long house along the road, hipped at the east end
    block(-13.3, 18.1, -4, 12.4, 2, 14.7, wall),
    faces(
      TILE,
      [e(-13.9, 15.3), e(18.5, 15.3), R, L],
      [e(-13.9, 1.4), e(18.5, 1.4), R, L],
      [e(-13.9, 15.3), e(-13.9, 1.4), L],
    ),
    faces(wall, [
      [18.1, 12.3, 14.7],
      [18.1, 12.3, 2],
      [18.1, 17.25, 8.4],
    ]),
    ...repeat(6, (i) => [...shut(-7 + i * 3.6, 8.9), ...shut(-7 + i * 3.6, 5.1)]),
    ...repeat(3, (i) => onSide(box(0.95, 1.65, 0.1, PAINT.glass), 3, 13.3, 4.6 + i * 3.6, 8.9)),
    ...chimney(-7.4, 13.3, 13, 16.9),
    ...chimney(-0.2, 12.9, 13.3, 17.5),
    ...chimney(9.4, 12.2, 13.8, 18),
    // low store in front of it, with a terrace on top
    block(0, 14.5, -2, 4.1, 14.6, 18.4, 0xa89c86),
    block(-0.2, 14.7, 4.1, 4.3, 14.72, 18.6, FRAME),
    box(2.6, 2.4, 0.12, SHUTTER).translate(3.4, 0.2, 18.4),
    box(2.6, 2.4, 0.12, SHUTTER).translate(8.2, 0.6, 18.4),
    // link to the keep
    block(18, 24.6, -2, 13.4, 9.5, 14.3, wall),
    gable(8, 1.9, 5.8, TILE).translate(21.2, 13.3, 11.9),
    // keep of the 13th century: rubble, hardly a window
    keep(box(9.3, 18, 10.2, DARK_RUBBLE).translate(0, -4, 0)),
    keep(hip(10.3, 5.2, 11.2, 5.4, TILE).translate(0, 13.9, 0)),
    keep(box(0.7, 1, 0.1, HOLE).translate(-1.6, 10.6, 5.1)),
    ...[
      [-2.2, 3.1],
      [2.4, 3.1],
    ].flatMap(([x, z]) => chimney(0, 0, 15.2, 18.6).map((g) => keep(g.translate(x!, 0, z!)))),
    ...[0, 3].flatMap((s) =>
      stones(50, s ? 10 : 9.1, 13.5, [0xa59b86, 0x7d7564, 0x988e78]).map((g) =>
        keep(onSide(g, s, s ? 4.64 : 5.09, 0, 0)),
      ),
    ),
    // round tower at the corner towards the road
    column(3.5, 3.1, 17.5, RUBBLE, 24).translate(28.4, -4, 16.2),
    column(3.5, 0.05, 2.9, TILE, 24).translate(28.4, 13.4, 16.2),
    box(0.3, 1.1, 0.5, HOLE).translate(28.4, 9.5, 19.2),
    // shed beside it
    block(20.9, 26.4, 0, 7.6, 14.4, 18.4, 0xa89c86),
    faces(TILE, [
      [20.5, 7.4, 18.9],
      [26.6, 7.4, 18.9],
      [26.6, 9.4, 14.3],
      [20.5, 9.4, 14.3],
    ]),
    box(3.4, 3.6, 0.12, PAINT.darkWood).translate(23.4, 2.9, 18.4),
    // wing towards the lake
    block(-0.5, 6.1, -9, 12, -13.2, 2.1, wall),
    gable(15.9, 2.9, 7.7, TILE)
      .rotateY(Math.PI / 2)
      .translate(2.8, 11.9, -5.6),
    block(-0.9, 5.2, 10, 14.6, -3.2, 2.9, wall),
    hip(7, 2.7, 7, 1, TILE).translate(2.15, 14.5, -0.1),
    block(-7.3, -0.4, -9, 8, -12.4, -2.8, wall),
    faces(TILE, [
      [-7.8, 7.8, -12.9],
      [-7.8, 7.8, -2.4],
      [-0.5, 12.4, -2.4],
      [-0.5, 12.4, -12.9],
    ]),
    faces(wall, [
      [-7.3, 7.9, -12.4],
      [-0.5, 7.9, -12.4],
      [-0.5, 12.2, -12.4],
    ]),
    ...repeat(3, (i) =>
      repeat(3, (j) => onSide(box(0.95, 1.6, 0.1, PAINT.glass), 2, 13.2, -4.9 + i * 2.1, 0.5 + j * 3.6)),
    ),
    ...chimney(2.8, -9, 14, 16.4),
    // flag
    bar([19.3, 12, 13.2], [19.3, 23, 13.2], 0.08, PAINT.white),
    box(1.5, 1.5, 0.05, PAINT.red).translate(20.1, 21.3, 13.2),
    box(0.94, 0.28, 0.12, PAINT.white).translate(20.1, 21.91, 13.2),
    box(0.28, 0.94, 0.12, PAINT.white).translate(20.1, 21.58, 13.2),
  ];
  return model(p.map((g) => g.translate(-10.74, 0, -5.8)));
}

/** Villa « Le Lac »: the long flat metal box between road and lake, with roof garden and the window in the garden wall. */
function villaLeLac(): THREE.Mesh {
  const white = PAINT.white;
  const [x0, x1, z0, z1, top] = [-10.7, 6.2, -2.3, 2.2, 3.55];
  const streetWall = 0xc9c6bc;
  const p: Geo[] = [
    block(x0, x1, -2, top, z0, z1, ZINC),
    block(x0 - 0.06, x1 + 0.06, top, top + 0.14, z0 - 0.06, z1 + 0.06, 0xb9bec2),
    block(x0 + 0.5, x1 - 0.5, top + 0.1, top + 0.24, z0 + 0.5, z1 - 0.5, 0x76804a),
    // corrugated sheets: lying on the lake side, standing on the street side
    ...repeat(12, (i) => block(x0, x1, 0.15 + i * 0.28, 0.22 + i * 0.28, z0 - 0.05, z0, 0x7f878d)),
    ...repeat(48, (i) => block(x0 + 0.15 + i * 0.35, x0 + 0.22 + i * 0.35, 0, top, z1, z1 + 0.05, 0x7f878d)),
    // ribbon window of eleven metres
    block(-7.9, 3.1, 1.15, 2.35, z0 - 0.12, z0, PAINT.glass),
    block(-8.1, 3.3, 2.35, 2.65, z0 - 0.3, z0, white),
    block(-8, 3.2, 1.05, 1.17, z0 - 0.2, z0, white),
    ...repeat(13, (i) => block(-7.95 + i * 0.91, -7.87 + i * 0.91, 1.15, 2.35, z0 - 0.17, z0, white)),
    // street side: door with its canopy, narrow windows
    block(2.1, 3.3, 0.3, 2.4, z1, z1 + 0.1, 0xb6ad92),
    block(1.7, 3.8, 2.6, 2.75, z1, z1 + 1, 0xb9bec2),
    block(1.1, 1.5, 0.9, 2.3, z1, z1 + 0.1, PAINT.glass),
    ...repeat(3, (i) => block(-8 + i * 2.6, -6.6 + i * 2.6, 2.5, 3.1, z1, z1 + 0.1, PAINT.glass)),
    // on the roof: skylight, chimneys, rail
    block(-9.2, -7.6, top + 0.1, top + 0.75, -1.8, 1.4, PAINT.glass),
    block(-9.3, -7.5, top + 0.75, top + 0.85, -1.9, 1.5, white),
    ...[-0.1, 3.6].flatMap((x) => [
      box(0.5, 1.1, 0.5, white).translate(x, top, 0.6),
      box(0.7, 0.12, 0.7, 0xb9bec2).translate(x, top + 1.1, 0.6),
    ]),
    // roof over the garden seat at the east end
    block(-13.3, x0, 3, 3.3, z0, 1.1, white),
    ...[z0 + 0.12, 1].map((z) => bar([-13.2, -1, z], [-13.2, 4.2, z], 0.05, white)),
    bar([-13.2, 4.2, z0 + 0.12], [-13.2, 4.2, 1], 0.04, white),
    bar([-13.2, 4.2, z0 + 0.12], [x0, 4.2, z0 + 0.12], 0.04, white),
    bar([-13.2, 3.75, z0 + 0.12], [x0, 3.75, z0 + 0.12], 0.04, white),
    bar([-13.2, 3.75, z0 + 0.12], [-13.2, 3.75, 1], 0.04, white),
    // west end: raised room on the street, painted walls and the trellis
    block(6.4, 9.7, -2, 5.2, 2.3, 6, streetWall),
    block(6.3, 9.8, 5.2, 5.36, 2.2, 6.1, white),
    block(7, 9, 3.6, 4.5, 6, 6.08, PAINT.glass),
    block(6.5, 6.7, -2, 5, -2, 2.3, 0xd09a98),
    block(6.9, 9.6, -2, 1.3, -2.3, -2.1, 0xa04a36),
    ...[6.8, 9.7].map((x) => block(x - 0.1, x + 0.1, -2, 5.2, -2.35, -2.05, white)),
    ...[3.1, 5.1].map((y) => block(6.7, 9.8, y, y + 0.16, -2.36, -2.04, white)),
    ...repeat(8, (i) => block(7.1 + i * 0.33, 7.16 + i * 0.33, 1.3, 5.1, -2.22, -2.16, 0xa5673c)),
    ...repeat(11, (i) => block(6.9, 9.6, 1.45 + i * 0.33, 1.51 + i * 0.33, -2.24, -2.18, 0xa5673c)),
    // wall along the street with the gate
    block(-21, 1.2, -1, 2.1, 4.5, 4.75, streetWall),
    block(4.2, 6.4, -1, 2.1, 4.5, 4.75, streetWall),
    block(0.8, 1.2, 2.1, 3, 4.48, 4.77, streetWall),
    block(4.2, 4.6, 2.1, 3, 4.48, 4.77, streetWall),
    block(0.8, 4.6, 3, 3.35, 4.46, 4.79, streetWall),
    ...[0.3, 1.9].map((y) => bar([1.2, y + 0.3, 4.6], [4.2, y + 0.3, 4.6], 0.05, white)),
    ...repeat(11, (i) => bar([1.3 + i * 0.28, 0.4, 4.6], [1.3 + i * 0.28, 2.2, 4.6], 0.025, white, 4)),
    bar([1.25, 2.15, 4.6], [2.7, 0.65, 4.6], 0.05, white),
    bar([4.15, 2.15, 4.6], [2.7, 0.65, 4.6], 0.05, white),
    // garden walls; the one on the lake has the famous opening
    block(-21, -20.75, -3, 2.1, -6.3, 4.5, white),
    slab(
      [
        [-20.9, -3],
        [-13.2, -3],
        [-13.2, 2.2],
        [-20.9, 2.2],
      ],
      0.35,
      white,
      [
        [
          [-17.9, 0.5],
          [-16, 0.5],
          [-16, 1.8],
          [-17.9, 1.8],
        ],
      ],
    ).translate(0, 0, -6.1),
    block(-17.9, -16, 0.55, 0.65, -6, -5.1, PAINT.concrete),
    bar([-17, -1, -5.3], [-17, 0.6, -5.3], 0.07, PAINT.concrete),
    // old quay wall
    block(-21, 10, -4, -0.25, -6.9, -6.4, 0x8d8a80),
  ];
  return model(p);
}

export const LANDMARKS: RouteLandmark[] = [
  {
    name: 'Temple de Villette',
    e: 2544097.05,
    n: 1149408.6,
    facing: 235.3,
    replaceM: 9,
    clearM: 17,
    build: villette,
  },
  {
    name: 'Tour de Marsens',
    e: 2547493.4,
    n: 1148836.9,
    facing: 211,
    replaceM: 12,
    clearM: 105,
    build: marsens,
  },
  {
    name: 'Temple de Chexbres',
    e: 2549237.3,
    n: 1148096.5,
    facing: 165.7,
    replaceM: 12,
    clearM: 26,
    build: chexbres,
  },
  {
    name: 'Église de St-Saphorin',
    e: 2550648,
    n: 1147112,
    facing: 205,
    replaceM: 17,
    clearM: 32,
    build: saintSaphorin,
  },
  {
    name: 'Villa « Le Lac »',
    e: 2553205,
    n: 1146524,
    facing: 11.7,
    replaceM: 5,
    clearM: 8,
    build: villaLeLac,
  },
  {
    name: 'Château de Glérolles',
    e: 2549938,
    n: 1147200,
    facing: 6.6,
    replaceM: 23,
    clearM: 32,
    build: glerolles,
  },
];
