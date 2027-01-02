import * as THREE from 'three';
import { bar, box, column, model, paint, PAINT, repeat, slab } from './kit';
import type { RouteLandmark } from './types';

type Geo = THREE.BufferGeometry;
type Parts = Geo[];
type P2 = readonly [number, number];
type P3 = readonly [number, number, number];

const DEG = Math.PI / 180;
/** Turns for a part made to face +z: south front, east (+x), back and west (−x) side. */
const [EAST, BACK, WEST] = [90, 180, -90];
const SIDES = [0, EAST, BACK, WEST];

/** Turns parts (degrees) and moves them. */
const put = (parts: Parts, x: number, y: number, z: number, turn = 0): Parts =>
  parts.map((g) => g.rotateY(turn * DEG).translate(x, y, z));

/** The same parts on all four sides of a tower: `half` is the distance of its walls from (x, z). */
const around = (x: number, z: number, half: number, part: (side: number) => Parts): Parts =>
  SIDES.flatMap((a, i) => put(part(i), x + Math.sin(a * DEG) * half, 0, z + Math.cos(a * DEG) * half, a));

/** Flat convex polygons. */
function faces(polygons: readonly (readonly P3[])[], colour: number): Geo {
  const v: number[] = [];
  for (const p of polygons) for (let i = 2; i < p.length; i++) v.push(...p[0]!, ...p[i - 1]!, ...p[i]!);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  return paint(g, colour);
}

/** Walls over a ground plan [x, z], from y0 to y1. */
const walls = (plan: readonly P2[], y0: number, y1: number, colour: number): Geo =>
  slab(
    plan.map(([x, z]): P2 => [x, -z]),
    y1 - y0,
    colour,
  )
    .rotateX(-Math.PI / 2)
    .translate(0, y1, 0);

/** Roof from the eaves [x, z] up to a ridge; each corner leans to the nearer end of the ridge. */
function roof(eaves: readonly P2[], y: number, ridge: readonly [P2, P2], top: number, colour: number): Geo {
  const end = ([x, z]: P2) =>
    Math.hypot(ridge[0][0] - x, ridge[0][1] - z) < Math.hypot(ridge[1][0] - x, ridge[1][1] - z) ? 0 : 1;
  const low = ([x, z]: P2): P3 => [x, y, z];
  const high = (i: 0 | 1): P3 => [ridge[i][0], top, ridge[i][1]];
  const polygons = eaves.map((a, i): P3[] => {
    const b = eaves[(i + 1) % eaves.length]!;
    const [ea, eb] = [end(a), end(b)] as (0 | 1)[] as [0 | 1, 0 | 1];
    return ea === eb ? [low(a), low(b), high(ea)] : [low(a), low(b), high(eb), high(ea)];
  });
  return faces([...polygons, eaves.map(low)], colour);
}

/** Open gable roof along z (front at z = 0, `len` deep) with a board along the front edge. */
const saddle = (half: number, y: number, top: number, len: number, colour: number, edge: number): Parts => {
  const chevron = (t: number, o: number): P2[] => [
    [-half, y + o],
    [0, top + o],
    [half, y + o],
    [half, y + o + t],
    [0, top + o + t],
    [-half, y + o + t],
  ];
  return [slab(chevron(0.3, 0), len, colour), slab(chevron(0.42, -0.1), 0.12, edge).translate(0, 0, 0.08)];
};

/** Faceted spire from [half width, height] pairs; 4 sides stand square to the axes. */
function spire(profile: readonly P2[], sides: number, colour: number): Geo {
  const step = (2 * Math.PI) / sides;
  const at = ([r, y]: P2, i: number): P3 => {
    const a = (i + 0.5) * step;
    const R = r / Math.cos(step / 2);
    return [Math.sin(a) * R, y, Math.cos(a) * R];
  };
  const polygons: P3[][] = [];
  for (let k = 1; k < profile.length; k++)
    for (let i = 0; i < sides; i++)
      polygons.push([
        at(profile[k - 1]!, i),
        at(profile[k - 1]!, i + 1),
        at(profile[k]!, i + 1),
        at(profile[k]!, i),
      ]);
  return faces(polygons, colour);
}

/** Like `slab` for a convex outline, without the back that nobody sees. */
const plate = (outline: readonly P2[], depth: number, colour: number): Geo =>
  faces(
    [
      outline.map(([x, y]): P3 => [x, y, 0]),
      ...outline.map(([x, y], i): P3[] => {
        const [u, v] = outline[(i + 1) % outline.length]!;
        return [
          [x, y, 0],
          [x, y, -depth],
          [u, v, -depth],
          [u, v, 0],
        ];
      }),
    ],
    colour,
  );

/** Outline with a round top, standing on y = 0. */
const arch = (w: number, h: number, n = 7): P2[] => [
  [-w / 2, 0],
  [w / 2, 0],
  ...Array.from({ length: n + 1 }, (_, i): P2 => {
    const a = (Math.PI * i) / n;
    return [(Math.cos(a) * w) / 2, h - w / 2 + (Math.sin(a) * w) / 2];
  }),
];

/** Arched window on a wall: surround, glass and (if given) glazing bars. Foot at y = 0. */
const archWindow = (w: number, h: number, frame: number, glass: number = PAINT.glass, bars = 0): Parts => [
  plate(arch(w + 0.6, h + 0.5), 0.2, frame).translate(0, -0.2, 0.07),
  plate(arch(w, h), 0.2, glass).translate(0, 0, 0.12),
  ...(bars
    ? [
        box(0.1, h - 0.1, 0.06, bars).translate(0, 0, 0.14),
        ...repeat(Math.floor((h - w / 2) / 0.9), (i) =>
          box(w, 0.08, 0.06, bars).translate(0, 0.9 * (i + 1), 0.15),
        ),
      ]
    : []),
];

/**
 * Moves a model whose own origin lies (e, n) metres from the landmark's: so the circle of `replaceM` can have its
 * centre where it takes away the right buildings.
 */
function shifted(mesh: THREE.Mesh, facing: number, e: number, n: number): THREE.Mesh {
  const [s, c] = [Math.sin(facing * DEG), Math.cos(facing * DEG)];
  mesh.geometry.translate(s * n - c * e, 0, s * e + c * n);
  return mesh;
}

/** Round plate facing +z, centre at the origin. */
const disc = (r: number, colour: number, z: number, sides = 24): Geo =>
  plate(
    Array.from({ length: sides }, (_, i): P2 => {
      const a = (2 * Math.PI * i) / sides;
      return [Math.cos(a) * r, Math.sin(a) * r];
    }),
    0.1,
    colour,
  ).translate(0, 0, z + 0.1);

/** Clock with twelve marks and two hands (ten past ten), centre at y = 0. */
const clock = (r: number, face: number, marks: number, hands = marks): Parts => [
  disc(r, face, 0.05),
  ...repeat(12, (i) =>
    box(r * 0.09, r * 0.2, 0.05, marks)
      .translate(0, r * 0.72, 0.16)
      .rotateZ(i * 30 * DEG),
  ),
  box(r * 0.1, r * 0.5, 0.05, hands)
    .translate(0, 0, 0.2)
    .rotateZ(55 * DEG),
  box(r * 0.07, r * 0.75, 0.05, hands)
    .translate(0, 0, 0.26)
    .rotateZ(-62 * DEG),
];

/** Ball and vane (or cross) on a tip. */
const finial = (y: number, h: number): Parts => [
  column(0.07, 0.05, h, PAINT.steel, 5).translate(0, y, 0),
  paint(new THREE.IcosahedronGeometry(0.32, 1).translate(0, y + h * 0.35, 0), PAINT.gold),
  box(1, 0.12, 0.08, PAINT.gold).translate(0, y + h * 0.78, 0),
];

/** Corner stones in two lengths up the edges of a square tower. */
const quoins = (half: number, y0: number, y1: number, colour: number): Parts =>
  [0, 1, 2, 3].flatMap((c) => {
    const [sx, sz] = [c & 1 ? 1 : -1, c & 2 ? 1 : -1];
    return repeat(Math.floor((y1 - y0) / 1.3), (i) => {
      const long = (i + c) % 2 ? 1.5 : 0.9;
      return box(long, 0.65, 2.4 - long, colour).translate(
        sx * (half + 0.05 - long / 2),
        y0 + i * 1.3,
        sz * (half + 0.05 - (2.4 - long) / 2),
      );
    });
  });

const SHINGLE = 0x5c4236;
const STONE = 0x9c978a;
const CREAM = 0xd9cfb2;

/** St. Mauritius: rubble tower with the painted saint, long cream nave, Gothic choir above the Sitter. */
function mauritius(): THREE.Object3D {
  const p: Parts = [];
  // nave, choir, sacristy
  p.push(box(37.3, 18.3, 23.1, CREAM).translate(3.65, -3, -0.75));
  p.push(box(37.5, 4, 23.3, STONE).translate(3.65, -3.2, -0.75));
  p.push(box(37.9, 0.5, 23.7, PAINT.white).translate(3.65, 14.75, -0.75));
  const r1: P2[] = [
    [-15.6, 11.4],
    [22.9, 11.4],
    [22.9, -12.9],
    [-15.6, -12.9],
  ];
  p.push(
    roof(
      r1,
      15.2,
      [
        [-7, -0.8],
        [13.5, -0.8],
      ],
      24.8,
      SHINGLE,
    ),
  );
  const choir: P2[] = [
    [13, 4.5],
    [28.6, 4.5],
    [32.5, 1],
    [32.5, -4.4],
    [28.6, -7.9],
    [13, -7.9],
  ];
  p.push(walls(choir, -9, 17.2, CREAM));
  const wide = choir.map(([x, z]): P2 => [x + (x > 20 ? 0.6 : 0), z + (z > -1.7 ? 0.6 : -0.6)]);
  p.push(
    roof(
      wide,
      17.1,
      [
        [13, -1.7],
        [27, -1.7],
      ],
      23.4,
      SHINGLE,
    ),
  );
  p.push(box(7, 15, 6.4, CREAM).translate(24.8, -7, -10.9));
  p.push(
    faces(
      [
        [
          [20.9, 7.8, -14.5],
          [28.7, 7.8, -14.5],
          [28.7, 11, -7.8],
          [20.9, 11, -7.8],
        ],
      ],
      SHINGLE,
    ),
  );
  // tall windows of the choir, with buttresses between
  const gothic = () => archWindow(1.7, 9.5, STONE);
  p.push(...put(gothic(), 32.5, 5, -1.7, EAST));
  p.push(...put(gothic(), 30.55, 5, 2.75, 48), ...put(gothic(), 30.55, 5, -6.15, 132));
  p.push(...put(gothic(), 25.6, 5, 4.5));
  for (const [x, z, a] of [
    [32.6, 1.1, 69],
    [32.6, -4.5, 111],
    [28.6, 4.6, 24],
    [28.6, -8, 156],
  ] as const)
    p.push(...put([box(0.9, 24, 1.3, STONE)], x, -9, z, a));
  // both long sides: seven arched windows, door with a small roof in the middle
  for (const [z, turn] of [
    [10.8, 0],
    [-12.3, BACK],
  ] as const) {
    for (let i = 0; i < 7; i++) {
      const door = i === 3;
      p.push(...put(archWindow(2, door ? 4.6 : 7.6, STONE), -11.5 + i * 5, door ? 7.6 : 4.6, z, turn));
    }
    p.push(
      ...put(
        [
          ...archWindow(1.9, 3.4, STONE, 0x6e3f22),
          box(3.8, 0.3, 1.8, SHINGLE).translate(0, 4.6, 0.8),
          box(0.3, 4.6, 0.3, STONE).translate(-1.7, 0, 1.4),
          box(0.3, 4.6, 0.3, STONE).translate(1.7, 0, 1.4),
        ],
        3.5,
        0.3,
        z,
        turn,
      ),
    );
  }
  // gable over the north door
  p.push(
    ...put(
      [
        slab(
          [
            [-6, 0],
            [6, 0],
            [0, 3.6],
          ],
          0.5,
          CREAM,
        ),
        ...saddle(6.4, -0.2, 3.7, 7, SHINGLE, PAINT.white),
      ],
      3.5,
      15.2,
      -12.75,
      BACK,
    ),
  );
  // tower
  const T: P2 = [-18, -2.9];
  const rubble = 0xa4906c;
  const tower: Parts = [
    box(9.9, 13.8, 9.9, rubble).translate(0, -3, 0),
    box(9.6, 8.2, 9.6, rubble).translate(0, 10.8, 0),
    box(9.3, 10.2, 9.3, rubble).translate(0, 19, 0),
    box(10.2, 4.6, 10.2, STONE).translate(0, -3, 0),
    box(10.1, 0.4, 10.1, STONE).translate(0, 10.7, 0),
    box(9.8, 0.4, 9.8, STONE).translate(0, 18.8, 0),
    box(9.8, 0.5, 9.8, STONE).translate(0, 28.7, 0),
    ...[-1, 1].flatMap((sx) =>
      [-1, 1].flatMap((sz) => [
        box(1, 12, 1, STONE).translate(sx * 4.52, 0, sz * 4.52),
        box(1, 8, 1, STONE).translate(sx * 4.37, 11, sz * 4.37),
        box(1, 10, 1, STONE).translate(sx * 4.22, 19, sz * 4.22),
      ]),
    ),
    spire(
      [
        [5.4, 29],
        [4.5, 30.2],
        [0.05, 40],
      ],
      4,
      0x55504c,
    ),
    ...finial(39.8, 2.4),
  ];
  const belfry = () => archWindow(1.1, 3.6, STONE, 0x25272a);
  tower.push(
    ...around(0, 0, 4.65, (side) => {
      const south = side === 0;
      const face = [
        box(3.3, 3.3, 0.1, 0x3a1512).translate(0, -1.65, 0.05),
        ...clock(1.65, 0x6d1f17, PAINT.gold),
      ];
      const out = put(face, south ? 2.2 : 0, 21.4, 0);
      if (south) out.push(...put(belfry(), 2.2, 24.2, 0));
      else out.push(...put(belfry(), -1.1, 24.2, 0), ...put(belfry(), 1.1, 24.2, 0));
      return out;
    }),
  );
  // single blocks in the rubble walls
  tower.push(
    ...around(0, 0, 0, (side) =>
      repeat(44, (i) => {
        const y = 2 + ((i * 7.3 + side * 3.1) % 16.4);
        const half = y > 10.3 ? 4.8 : 4.95;
        return box(0.5 + ((i * 3) % 5) * 0.15, 0.42, 0.1, [0xbba57c, 0x8d8068, 0xb39a6c][i % 3]!).translate(
          -3.5 + ((i * 2.61 + side) % 7),
          y > 10 && y < 11.3 ? 12 : y,
          half,
        );
      }),
    ),
  );
  // St. Maurice on the south face: armour, halo, lance with a red flag, shield
  const red = 0x9a3b28;
  const saint: Parts = [
    box(0.5, 2.3, 0.08, 0x8b5a44).translate(-0.4, 0, 0),
    box(0.5, 2.3, 0.08, 0x8b5a44).translate(0.4, 0, 0),
    box(1.6, 1, 0.08, red).translate(0, 2.1, 0.02),
    box(1.5, 1.6, 0.08, 0xa8694a).translate(0, 3.1, 0),
    disc(0.75, PAINT.gold, -0.02, 16).translate(0, 5.4, 0),
    disc(0.42, 0x7a4b34, 0.06, 12).translate(0, 5.35, 0),
    box(0.14, 7.6, 0.08, 0x5b3322).translate(-1.35, 0, 0.02),
    box(1.1, 1.1, 0.08, red).translate(-0.75, 6.5, 0),
    box(0.9, 0.22, 0.08, PAINT.white).translate(-0.75, 6.94, 0.05),
    box(0.95, 1.6, 0.08, red).translate(1.1, 1.5, 0.06),
  ];
  tower.push(...put(saint, -1.7, 19.6, 4.72));
  p.push(...put(tower, T[0], 0, T[1]));
  // porch beside the tower, terrace wall with railing above the street
  p.push(box(4.6, 0.3, 4.6, SHINGLE).translate(-17.4, 5.4, 5));
  p.push(
    box(4.2, 2, 4.2, CREAM).translate(-17.4, 3.5, 5),
    box(3.2, 3.5, 3, 0x6d675c).translate(-16.6, 0, 4.2),
  );
  for (const [x, z] of [
    [-19.2, 6.8],
    [-17.4, 6.8],
    [-15.6, 6.8],
    [-19.2, 3.2],
  ] as const)
    p.push(column(0.24, 0.2, 3.6, STONE, 10).translate(x, 0, z));
  const edge: P2[] = [
    [-20, 11.2],
    [-8, 12.9],
    [6, 14],
    [20, 14.2],
    [25, 11.5],
  ];
  p.push(walls([...edge, [25, 4], [-20, 2]], -6, 0.15, 0xcfc7b0));
  for (let i = 1; i < edge.length; i++) {
    const [a, b] = [edge[i - 1]!, edge[i]!];
    const at = (t: number, y: number): P3 => [a[0] + (b[0] - a[0]) * t, y, a[1] + (b[1] - a[1]) * t - 0.2];
    p.push(bar(at(0, 1.15), at(1, 1.15), 0.05, 0x3b3d3f), bar(at(0, 0.7), at(1, 0.7), 0.03, 0x3b3d3f));
    const n = Math.max(2, Math.round(Math.abs(b[0] - a[0]) / 2));
    p.push(...repeat(n, (k) => bar(at(k / n, 0), at(k / n, 1.15), 0.04, 0x3b3d3f, 4)));
  }
  return shifted(model(p), 173.1, -4, -17);
}

/** Upright rectangle facing +z, foot at y = 0. */
const pane = (w: number, h: number, colour: number): Geo =>
  faces(
    [
      [
        [-w / 2, 0, 0],
        [w / 2, 0, 0],
        [w / 2, h, 0],
        [-w / 2, h, 0],
      ],
    ],
    colour,
  );

/** Row of small framed windows, with shutters if given. */
const row = (n: number, w: number, h: number, gap: number, frame: number, shutter = 0): Parts =>
  repeat(n, (i) => {
    const x = (i - (n - 1) / 2) * gap;
    return [
      plate(rect(w, h), 0.12, frame).translate(x, 0, 0.11),
      pane(w - 0.22, h - 0.22, PAINT.glass).translate(x, 0.11, 0.16),
      pane(0.07, h - 0.2, frame).translate(x, 0.1, 0.2),
      ...(shutter ? [-1, 1].map((s) => pane(w * 0.45, h, shutter).translate(x + s * w * 0.76, 0, 0.1)) : []),
    ];
  });

/** Rectangle on y = 0. */
const rect = (w: number, h: number): P2[] => [
  [-w / 2, 0],
  [w / 2, 0],
  [w / 2, h],
  [-w / 2, h],
];

/** Hotel Säntis: dark red timber front with pink painted bands, and the pale blue house beside it. */
function saentis(): THREE.Object3D {
  const p: Parts = [];
  const [dark, pink, yellow, post] = [0x74261a, 0xc0527c, 0xdcb04a, 0xa0692c];
  const X = 5.7;
  const Z = 3;
  // body, side gables towards the street and the neighbour
  p.push(box(14.4, 11.2, 12, PAINT.white).translate(X, -3, Z - 6.05));
  p.push(...put(saddle(8.5, 8, 13.3, 14.2, 0x57443a, 0xd2cec4), X, 0, Z + 1.2));
  p.push(
    slab(
      [
        [-7.2, 3],
        [7.2, 3],
        [7.2, 8.6],
        [0, 13.2],
        [-7.2, 8.6],
      ],
      0.25,
      dark,
    ).translate(X, 0, Z + 0.1),
  );
  p.push(
    slab(
      [
        [-7.2, 3],
        [7.2, 3],
        [7.2, 8.6],
        [0, 13.2],
        [-7.2, 8.6],
      ],
      0.25,
      PAINT.white,
    ).translate(X, 0, Z - 11.8),
  );
  p.push(
    ...put(
      [
        slab(
          [
            [-4.2, 8],
            [4.2, 8],
            [4.2, 9.6],
            [0, 12],
            [-4.2, 9.6],
          ],
          13.6,
          PAINT.white,
        ),
        ...saddle(5.1, 9, 12, 14.9, 0x57443a, 0xd2cec4).map((g) => g.translate(0, 0, 0.7)),
        ...put(row(4, 1, 1.25, 1.5, 0xf0ede4), 0, 8.6, 0),
      ],
      X + 7.2,
      0,
      -4.2,
      EAST,
    ),
  );
  // street side: two rows of windows, arcade below
  const street = [
    ...put(row(6, 1, 1.3, 1.9, 0xf0ede4), 0, 6, 0),
    ...put(row(6, 1, 1.3, 1.9, 0xf0ede4), 0, 3.7, 0),
    ...repeat(4, (i) => plate(arch(1.9, 2.6), 0.12, 0x3b3a38).translate(-4.2 + i * 2.8, 0.1, 0.05)),
  ];
  p.push(...put(street, X + 7.2, 0, -3.1, EAST));
  // front: ground floor with openings, pink bands in two halves, windows between them
  const f: Parts = [
    ...repeat(5, (i) => box(1.9, 2.3, 0.1, 0x35302c).translate(-5.4 + i * 2.7, 0.1, 0.16)),
    box(14.7, 0.22, 0.4, yellow).translate(0, 2.75, 0.2),
    box(14.7, 0.18, 0.35, yellow).translate(0, 7.25, 0.2),
    box(10.4, 0.18, 0.35, yellow).translate(0, 9.45, 0.2),
  ];
  const ornament = (w: number): Parts => [
    box(w, 1.02, 0.16, pink).translate(0, 0, 0.16),
    box(w, 0.1, 0.1, yellow).translate(0, 0, 0.24),
    box(w, 0.1, 0.1, yellow).translate(0, 0.92, 0.24),
    ...repeat(Math.round(w / 0.95), (i) => {
      const x = (i - (Math.round(w / 0.95) - 1) / 2) * 0.95;
      const ring = new THREE.TorusGeometry(0.2, 0.06, 3, 6, Math.PI * 1.5).rotateZ(i % 2 ? 2.4 : -0.8);
      return [
        paint(ring.translate(x, 0.51, 0.27), yellow),
        box(0.34, 0.09, 0.06, 0xe9c9b8)
          .rotateZ(i % 2 ? 0.7 : -0.7)
          .translate(x + 0.47, 0.48, 0.25),
      ];
    }),
  ];
  for (const sx of [-1, 1]) {
    for (const y of [2.98, 5.18]) f.push(...put(ornament(6.3), sx * 3.5, y, 0));
    for (const y of [4.05, 6.22]) f.push(...put(row(8, 0.66, 1, 0.78, 0xefe6cf), sx * 3.5, y, 0.1));
    f.push(box(0.3, 5.3, 0.3, post).translate(sx * 7.05, 2.9, 0.2));
  }
  f.push(box(0.3, 4.4, 0.3, post).translate(0, 2.9, 0.22));
  f.push(...put(ornament(6.4), 0, 7.45, 0), ...put(row(8, 0.72, 0.85, 0.88, 0xefe6cf), 0, 8.52, 0.1));
  f.push(
    ...put(row(1, 0.6, 0.7, 1, 0xefe6cf), -5, 8.5, 0.1),
    ...put(row(1, 0.6, 0.7, 1, 0xefe6cf), 5, 8.5, 0.1),
  );
  f.push(...put(archWindow(0.9, 1.5, post, 0x8da0ab), 0, 9.95, 0.1));
  // brackets under the eaves, two flags
  for (const sx of [-1, 1]) {
    for (const t of [0.2, 0.5, 0.8])
      f.push(box(0.16, 0.16, 1.1, yellow).translate(sx * 8.3 * t, 12.95 - 5.3 * t, 0.7));
    f.push(bar([sx * 0.5, 10.1, 0.2], [sx * 1.1, 11.5, 2.4], 0.04, PAINT.white));
  }
  const flag = (cross: boolean): Parts => [
    box(0.08, 1.5, 1.5, cross ? 0xc01a14 : PAINT.white),
    ...(cross
      ? [
          box(0.14, 0.95, 0.28, 0xf2f0ea).translate(0, 0.28, 0),
          box(0.14, 0.28, 0.95, 0xf2f0ea).translate(0, 0.61, 0),
        ]
      : [
          box(0.14, 0.75, 0.42, 0x1f1d1b).translate(0, 0.35, 0),
          box(0.14, 0.2, 0.7, 0x1f1d1b).translate(0, 0.85, 0),
        ]),
  ];
  f.push(...put(flag(true), 1, 9.8, 1.75, -62), ...put(flag(false), -1, 9.8, 1.75, 62));
  p.push(...put(f, X, 0, Z));
  // pale blue neighbour with a steeper gable
  const [B, blue, line] = [-7.9, 0xbfd0da, 0xa9683a];
  p.push(box(12.4, 10, 14, PAINT.white).translate(B, -3, Z - 7.3));
  const gableEnd = (y0: number, colour: number) =>
    slab(
      [
        [-6.2, y0],
        [6.2, y0],
        [6.2, 7.2],
        [0, 12.5],
        [-6.2, 7.2],
      ],
      0.25,
      colour,
    );
  p.push(gableEnd(3, blue).translate(B, 0, Z), gableEnd(3, PAINT.white).translate(B, 0, Z - 14.1));
  p.push(...put(saddle(6.75, 6.7, 12.5, 15.4, 0x80492f, 0xd8d4ca), B, 0, Z + 0.75));
  const b: Parts = [
    ...repeat(4, (i) => box(1.7, 2.2, 0.1, 0x35302c).translate(-4.3 + i * 2.9, 0.1, 0.04)),
    ...[2.95, 5.2, 7.3].map((y, i) => box([12.5, 12.5, 11.6][i]!, 0.16, 0.14, line).translate(0, y, 0.05)),
    ...[-6.1, -2, 2, 6.1].map((x) =>
      box(0.18, Math.abs(x) > 3 ? 4.2 : 6.9, 0.14, line).translate(x, 3, 0.05),
    ),
    ...[-4.05, 0, 4.05].flatMap((x) => [
      ...put(row(3, 0.8, 1.15, 0.95, 0xf1efe9), x, 3.6, 0),
      ...put(row(3, 0.8, 1.15, 0.95, 0xf1efe9), x, 5.8, 0),
    ]),
    ...put(row(4, 0.8, 1.05, 0.95, 0xf1efe9), 0, 7.9, 0),
    ...put(row(2, 0.7, 0.9, 0.9, 0xf1efe9), 0, 9.8, 0),
  ];
  p.push(...put(b, B, 0, Z));
  // terrace with cream awnings on the square
  for (let i = 0; i < 6; i++) {
    const x = -11.5 + i * 3.6;
    p.push(
      faces(
        [
          [
            [x - 1.7, 2.65, Z + 0.3],
            [x + 1.7, 2.65, Z + 0.3],
            [x + 1.7, 2.25, Z + 3.4],
            [x - 1.7, 2.25, Z + 3.4],
          ],
          [
            [x - 1.7, 2.25, Z + 3.4],
            [x + 1.7, 2.25, Z + 3.4],
            [x + 1.7, 1.95, Z + 3.42],
            [x - 1.7, 1.95, Z + 3.42],
          ],
        ],
        0xd9cfb8,
      ),
      bar([x - 1.6, 0, Z + 3.3], [x - 1.6, 2.3, Z + 3.3], 0.04, PAINT.steel),
      box(0.4, 1.9, 0.4, PAINT.limestone).translate(x + 1.75, -0.9, Z + 3.5),
      box(3.2, 0.07, 0.07, 0x2e3133).translate(x, 0.85, Z + 3.5),
      ...repeat(9, (k) => box(0.05, 0.9, 0.05, 0x2e3133).translate(x - 1.5 + k * 0.36, 0, Z + 3.5)),
    );
  }
  return model(p);
}

/** Pair of lancets with a round light under one stone arch. */
const biforium = (s = 1): Parts =>
  [
    plate(arch(2.5, 3.6), 0.2, 0xbcb39a).translate(0, -0.05, 0.05),
    plate(arch(1.7, 2.95), 0.2, PAINT.white).translate(0, 0, 0.1),
    plate(arch(0.65, 2, 5), 0.2, PAINT.glass).translate(-0.42, 0.1, 0.16),
    plate(arch(0.65, 2, 5), 0.2, PAINT.glass).translate(0.42, 0.1, 0.16),
    disc(0.24, PAINT.glass, 0.08, 10).translate(0, 2.4, 0),
    box(2.3, 0.18, 0.4, 0x8f897a).translate(0, -0.15, 0.1),
  ].map((g) => g.scale(s, s, s));

/** Maria Hilf in Haslen: Romanesque revival basilica, clock rings as wide as the tower. */
function haslen(): THREE.Object3D {
  const p: Parts = [];
  const [white, trim, brown] = [0xe6e3da, 0x9c9784, 0x5d4231];
  // nave with upper windows
  p.push(box(28.6, 18.3, 9.6, white).translate(-4.2, -4, -0.6));
  const nave: P2[] = [
    [-18.4, 4.8],
    [10.6, 4.8],
    [10.6, -6],
    [-18.4, -6],
  ];
  p.push(
    roof(
      nave,
      14.3,
      [
        [-18.4, -0.6],
        [10.6, -0.6],
      ],
      19.7,
      brown,
    ),
  );
  // aisles under lean-to roofs
  for (const s of [1, -1]) {
    const z = (d: number) => -0.6 + s * d;
    p.push(box(23, 12.6, 6.2, white).translate(-3.5, -4, z(7.4)));
    p.push(
      faces(
        [
          [
            [-15, 11, z(4.7)],
            [8.6, 11, z(4.7)],
            [8.6, 8.5, z(11)],
            [-15, 8.5, z(11)],
          ],
          [
            [-15, 8.3, z(11)],
            [8.6, 8.3, z(11)],
            [8.6, 8.5, z(11)],
            [-15, 8.5, z(11)],
          ],
        ],
        brown,
      ),
    );
    p.push(box(23.3, 2.2, 6.2, trim).translate(-3.5, -1.4, z(7.55)));
    for (let i = 0; i < 5; i++) p.push(...put(biforium(0.85), -14.4 + i * 5, 11.1, z(4.8), s > 0 ? 0 : BACK));
  }
  // gabled chapels at both ends of the south aisle, red verges
  const chapel = (x: number, half: number, door: boolean): Parts =>
    put(
      [
        slab(
          [
            [-half, -4],
            [half, -4],
            [half, 8],
            [0, 11.1],
            [-half, 8],
          ],
          6.2,
          white,
        ),
        ...saddle(half + 0.5, 7.6, 11.1, 6.6, brown, 0xa3221a).map((g) => g.translate(0, 0, 0.5)),
        box(half * 2 + 0.2, 2.2, 6.2, trim).translate(0, -1.4, -3),
        ...put(biforium(0.95), 0, 4.3, 0),
        disc(0.5, 0x8f897a, 0, 12).translate(0, 9.1, 0),
        disc(0.34, PAINT.glass, 0.06, 12).translate(0, 9.1, 0),
        ...[-1, 1].flatMap((sx) =>
          repeat(10, (i) =>
            box(i % 2 ? 1.1 : 0.7, 0.66, 0.2, trim).translate(
              sx * (half - (i % 2 ? 0.5 : 0.3)),
              0.9 + i * 0.66,
              -0.04,
            ),
          ),
        ),
        ...(door
          ? [
              plate(arch(2, 2.9), 0.2, 0xbcb39a).translate(0, 0, 0.14),
              plate(arch(1.3, 2.5), 0.2, 0x5a2e1a).translate(0, 0, 0.2),
            ]
          : []),
      ],
      x,
      0,
      10.5,
    );
  p.push(...chapel(-15.2, 3.6, true), ...chapel(5.2, 3.4, false));
  p.push(...put(biforium(), -9.2, 3.9, 9.9), ...put(biforium(), -0.6, 3.9, 9.9));
  for (let i = 0; i < 3; i++) p.push(...put(biforium(), -13 + i * 5.2, 3.9, -11.1, BACK));
  // south portal with stepped arches and terrace
  p.push(
    ...put(
      [
        plate(arch(5, 6.1, 14), 0.3, 0xbcb39a).translate(0, 0, 0.14),
        plate(arch(3.4, 5.1, 12), 0.3, 0x857f70).translate(0, 0, 0.22),
        plate(arch(2.3, 4.4, 10), 0.3, 0xa59d88).translate(0, 0, 0.3),
        box(1.7, 2.9, 0.1, 0x5a2e1a).translate(0, 0, 0.34),
        ...[-1.75, -1.25, 1.25, 1.75].map((x) => column(0.16, 0.16, 3, 0xcbc2a9, 8).translate(x, 0, 0.42)),
      ],
      -4.9,
      0.6,
      9.9,
    ),
    box(22, 5, 2, 0xa8a396).translate(-6, -4.4, 11.2),
    plate(arch(2.6, 1.5), 0.1, 0x2f2f2d).translate(-4.9, -1.2, 12.26),
  );
  // apse in the west with a gallery of small columns under the eaves
  const A: P2 = [-18.3, -0.6];
  p.push(
    ...put(
      [
        column(5.2, 5.2, 15, white, 28).translate(0, -4, 0),
        column(5.3, 5.3, 4, trim, 28).translate(0, -4, 0),
        column(4.7, 4.7, 2.4, 0x4a453d, 28).translate(0, 11, 0),
        column(5.35, 5.35, 0.3, 0xbcb39a, 28).translate(0, 10.9, 0),
        column(5.3, 5.3, 0.6, 0xbcb39a, 28).translate(0, 13.1, 0),
        column(5.9, 0.05, 5.6, brown, 28).translate(0, 13.6, 0),
        ...repeat(13, (i) => {
          const a = (180 + i * 15) * DEG;
          return column(0.17, 0.17, 2, 0xcbc2a9, 8).translate(Math.sin(a) * 5.1, 11.2, Math.cos(a) * 5.1);
        }),
      ],
      A[0],
      0,
      A[1],
    ),
  );
  for (const a of [-40, -90, -140])
    p.push(...put(biforium(), A[0] + Math.sin(a * DEG) * 5.15, 5.2, A[1] + Math.cos(a * DEG) * 5.15, a));
  for (const z of [6.9, -8.1])
    p.push(
      column(3.1, 3.1, 12, white, 20).translate(-18.2, -4, z),
      column(3.2, 3.2, 4.6, trim, 20).translate(-18.2, -4, z),
      column(3.6, 0.05, 3, brown, 20).translate(-18.2, 7.9, z),
    );
  // bell turret on the south-west chapel
  const turret: Parts = [
    spire(
      [
        [1.3, 13],
        [0.75, 13.7],
        [0.05, 18.6],
      ],
      8,
      0x6f7276,
    ),
    ...[-1, 1].flatMap((sx) =>
      [-1, 1].map((sz) => box(0.16, 2.6, 0.16, 0x2f6b46).translate(sx * 0.7, 10.6, sz * 0.7)),
    ),
    column(0.42, 0.22, 0.7, PAINT.gold, 10).translate(0, 11.9, 0),
    ...finial(18.5, 2.2),
  ];
  p.push(...put(turret, -15.2, 0, 8.6));
  // tower in the north-east corner
  const H = 3.65;
  const clockRed = 0x8f1d19;
  const tower: Parts = [
    box(2 * H, 31, 2 * H, white).translate(0, -4, 0),
    box(2 * H + 0.2, 6, 2 * H + 0.2, trim).translate(0, -4, 0),
    ...quoins(H, 2.2, 26.4, trim),
    box(2 * H + 0.5, 0.35, 2 * H + 0.5, 0x6b4a2f).translate(0, 26.6, 0),
    spire(
      [
        [H + 0.75, 26.9],
        [3.1, 28.1],
        [2.45, 30],
        [0.06, 46],
      ],
      4,
      brown,
    ),
    ...finial(45.8, 2.6),
  ];
  tower.push(
    ...around(0, 0, H, () => [
      ...put(
        [
          disc(2.9, 0xbcb39a, 0, 30),
          disc(2.72, clockRed, 0.06, 30),
          disc(1.85, 0xe9e5d8, 0.12, 32),
          ...repeat(12, (i) =>
            box(0.2, 0.62, 0.06, PAINT.gold)
              .translate(0, 1.98, 0.18)
              .rotateZ(i * 30 * DEG),
          ),
          ...[-0.85, 0, 0.85].map((x) =>
            plate(arch(0.58, x ? 1.7 : 2, 5), 0.14, PAINT.glass).translate(x, -0.85, 0.27),
          ),
          box(0.16, 1.5, 0.05, PAINT.gold)
            .rotateZ(55 * DEG)
            .translate(0, 0, 0.32),
          box(0.13, 2.4, 0.05, PAINT.gold)
            .rotateZ(-62 * DEG)
            .translate(0, 0, 0.38),
        ],
        0,
        23.4,
        0,
      ),
      ...put(biforium(0.8), 0, 15, 0),
      plate(arch(0.6, 1.6), 0.2, PAINT.glass).translate(0, 10.4, 0.08),
    ]),
  );
  p.push(...put(tower, 5.65, 0, -8.7));
  // east front with porch towards the road
  p.push(
    ...put(
      [
        slab(
          [
            [-4.8, 12],
            [4.8, 12],
            [4.8, 14.3],
            [0, 19.1],
            [-4.8, 14.3],
          ],
          0.3,
          white,
        ),
        ...put(biforium(1.15), 0, 10.4, 0),
      ],
      10.35,
      0,
      -0.6,
      EAST,
    ),
  );
  p.push(
    box(3.6, 10.6, 8.6, white).translate(11.9, -4, -0.6),
    box(3.7, 5, 8.7, trim).translate(11.95, -4, -0.6),
  );
  p.push(
    faces(
      [
        [
          [14.1, 6.3, 4.1],
          [14.1, 6.3, -5.3],
          [10, 8.9, -4],
          [10, 8.9, 2.8],
        ],
        [
          [14.1, 6.3, 4.1],
          [10, 6.3, 4.1],
          [10, 8.9, 2.8],
        ],
        [
          [14.1, 6.3, -5.3],
          [10, 6.3, -5.3],
          [10, 8.9, -4],
        ],
        [
          [14.1, 6.3, 4.1],
          [14.1, 6.3, -5.3],
          [10, 6.3, -5.3],
          [10, 6.3, 4.1],
        ],
      ],
      brown,
    ),
  );
  p.push(
    ...put(
      [
        plate(arch(3.4, 4.6), 0.2, 0xbcb39a).translate(0, 0, 0.14),
        plate(arch(2.3, 3.9), 0.2, 0x5a2e1a).translate(0, 0, 0.2),
      ],
      13.75,
      1.1,
      -0.6,
      EAST,
    ),
  );
  return shifted(model(p), 175.5, 0, -2);
}

/** Reformed church of Teufen: white preaching hall, tower with clock gables and a needle of a spire. */
function teufen(): THREE.Object3D {
  const p: Parts = [];
  const [white, copper] = [0xe6e3da, 0x35504a];
  const hall: P2[] = [
    [-20.8, 11.6],
    [2.6, 11.6],
    [2.6, 7.6],
    [9.6, 7.6],
    [13.6, 4],
    [13.6, -1.2],
    [9.6, -5.4],
    [2.6, -7.4],
    [-20.8, -7.4],
  ];
  p.push(walls(hall, -3, 8.4, white), walls(hall, -3, 0.7, STONE));
  p.push(
    roof(
      [
        [-21.4, 12.3],
        [3.2, 12.3],
        [3.2, -8],
        [-21.4, -8],
      ],
      8.2,
      [
        [-12.5, 2],
        [3.2, 2],
      ],
      18.1,
      SHINGLE,
    ),
  );
  p.push(
    roof(
      [
        [0, 8.3],
        [9.9, 8.3],
        [14.3, 4.3],
        [14.3, -1.5],
        [9.9, -6.1],
        [0, -6.1],
      ],
      9.2,
      [
        [0, 1.6],
        [8.6, 1.6],
      ],
      18.05,
      SHINGLE,
    ),
  );
  p.push(
    walls(
      [
        [1, 7.5],
        [9.6, 7.5],
        [13.5, 4],
        [13.5, -1.2],
        [9.6, -5.4],
        [1, -5.4],
      ],
      8,
      9.3,
      white,
    ),
  );
  // low annexes west and north
  p.push(
    box(2.6, 7.2, 20.5, white).translate(-21.9, -3, 1.2),
    box(21, 7.2, 2.4, white).translate(-10.6, -3, -8.5),
  );
  p.push(
    faces(
      [
        [
          [-23.5, 4, 12],
          [-23.5, 4, -10.1],
          [-20.7, 5.3, -7.3],
          [-20.7, 5.3, 12],
        ],
        [
          [-23.5, 4, -10.1],
          [0.5, 4, -10.1],
          [0.5, 5.3, -7.3],
          [-20.7, 5.3, -7.3],
        ],
      ],
      SHINGLE,
    ),
  );
  const tall = () => archWindow(1.6, 5, 0xb8b2a4, PAINT.glass, 0xdcd8cc);
  for (let i = 0; i < 5; i++) p.push(...put(tall(), -18.2 + i * 4.6, 2.2, 11.6));
  p.push(
    ...put(tall(), 6, 2.6, 7.6),
    ...put(tall(), 11.6, 2.6, 5.8, 48),
    ...put(tall(), 13.6, 2.6, 1.4, EAST),
  );
  p.push(...put(tall(), 11.6, 2.6, -3.3, 136));
  for (let i = 0; i < 5; i++)
    p.push(
      ...put(archWindow(1.2, 2.2, 0xb8b2a4), -18.6 + i * 4, 0.9, -9.7, BACK),
      ...put(archWindow(1.3, 1.5, 0xb8b2a4), -18.6 + i * 4, 6, -7.4, BACK),
    );
  for (let i = 0; i < 4; i++)
    p.push(...put(archWindow(1.2, 2.2, 0xb8b2a4), -23.2, 0.9, -5.5 + i * 4.6, WEST));
  // tower
  const H = 4.05;
  const t: Parts = [
    box(2 * H, 31.6, 2 * H, white).translate(0, -3, 0),
    box(2 * H + 0.24, 4, 2 * H + 0.24, STONE).translate(0, -3, 0),
    ...[9.5, 17.5, 28.3].map((y) => box(2 * H + 0.3, 0.35, 2 * H + 0.3, 0xb3ad9f).translate(0, y, 0)),
    ...quoins(H, 1.2, 28.2, 0xb3ad9f),
  ];
  // the walls rise into an ogee gable around each clock, under crossing gable roofs
  const ogee: P2[] = [
    [-H, 0],
    [H, 0],
    [2.9, 0.5],
    [1.9, 1.9],
    [0.9, 3.7],
    [0, 4.6],
    [-0.9, 3.7],
    [-1.9, 1.9],
    [-2.9, 0.5],
  ];
  const hood = ogee.map(([x, y]): P2 => [x * 1.1, y * 1.05 + 0.12]);
  t.push(
    ...around(0, 0, H, () => [
      slab(hood, H + 0.25, copper).translate(0, 28.55, 0.25),
      slab(ogee, 0.3, white).translate(0, 28.5, 0.33),
      ...put(clock(1.25, 0x3a1b18, PAINT.gold), 0, 29.3, 0.36),
      ...put(
        [
          ...put(archWindow(1.35, 3, 0x9a9486, 0x3c4240), -1.05, 0, 0),
          ...put(archWindow(1.35, 3, 0x9a9486, 0x3c4240), 1.05, 0, 0),
        ],
        0,
        23.4,
        0,
      ),
      plate(arch(0.55, 1.2), 0.2, PAINT.glass).translate(0, 20, 0.06),
      plate(arch(0.55, 1.2), 0.2, PAINT.glass).translate(0, 12.6, 0.06),
    ]),
  );
  t.push(
    spire(
      [
        [4.4, 28.5],
        [3.6, 30],
        [2.55, 32.4],
      ],
      4,
      copper,
    ),
    spire(
      [
        [2.75, 31.2],
        [2, 33.8],
        [1.45, 37],
        [0.95, 41.5],
        [0.5, 48],
        [0.05, 56],
      ],
      8,
      copper,
    ),
    ...finial(55.8, 2.6),
  );
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      t.push(
        column(0.5, 0.06, 2.6, copper, 8).translate(sx * (H - 0.1), 28.6, sz * (H - 0.1)),
        column(0.05, 0.03, 1.2, PAINT.gold, 5).translate(sx * (H - 0.1), 31, sz * (H - 0.1)),
      );
  p.push(...put(t, 5.1, 0, -9.3));
  return model(p);
}

/** Centre of the palace in the frame of the church. */
const TROGEN_PALACE: P2 = [-14.2, 31.8];

/** Double palace of the Zellweger family: five storeys with green shutters under a tall hipped roof. */
function palace(): Parts {
  const [front, white, pale, green] = [0xbdb5a1, 0xe2dfd5, 0xcfc6b0, 0x2c5548];
  const [W, D] = [29.4, 15.6];
  const p: Parts = [
    box(W, 17.4, D, white).translate(0, -4, 0),
    box(W - 0.1, 17.3, 0.3, front).translate(0, -4, D / 2),
    box(W + 0.3, 4.6, D + 0.6, STONE).translate(0, -4, 0),
    box(W + 0.9, 0.5, D + 1.2, pale).translate(0, 13.1, 0),
    roof(
      [
        [-W / 2 - 0.8, D / 2 + 0.9],
        [W / 2 + 0.8, D / 2 + 0.9],
        [W / 2 + 0.8, -D / 2 - 0.9],
        [-W / 2 - 0.8, -D / 2 - 0.9],
      ],
      13.5,
      [
        [-7, 0],
        [7, 0],
      ],
      20.6,
      SHINGLE,
    ),
    ...[-6.5, 6.5].map((x) => box(1, 2.6, 0.9, pale).translate(x, 19.4, 0)),
  ];
  for (const x of [-14.5, 0, 14.5]) p.push(box(0.55, 13, 0.2, pale).translate(x, 0.4, D / 2 + 0.15));
  for (let k = 0; k < 4; k++) {
    const y = 1.3 + k * 3.05;
    const h = k ? 1.75 : 1.6;
    for (const x of [-7.3, 7.3]) p.push(...put(row(6, 1.05, h, 2.25, 0xe9e6dc, green), x, y, D / 2 + 0.16));
    p.push(...put(row(4, 1.05, h, 3.4, 0xe9e6dc, green), -W / 2, y, 0, WEST));
    p.push(...put(row(4, 1.05, h, 3.4, 0xe9e6dc, green), W / 2, y, 0, EAST));
  }
  for (const x of [-6.2, 6.2]) {
    p.push(
      box(2.4, 3.4, 0.3, pale).translate(x, 0, D / 2 + 0.32),
      box(1.5, 2.6, 0.3, 0x5d3a20).translate(x, 0.1, D / 2 + 0.4),
      plate(arch(2.6, 1.5), 0.3, pale).translate(x, 3.3, D / 2 + 0.47),
    );
  }
  // dormers
  for (let i = 0; i < 6; i++)
    p.push(
      box(1.7, 1.1, 2, 0x6d3a2c).translate(-9.5 + i * 3.8, 14.9, D / 2 - 1.6),
      ...put(row(1, 1.3, 0.8, 1, 0xe9e6dc), -9.5 + i * 3.8, 15, D / 2 - 0.58),
    );
  return p;
}

/** Church of Trogen: sandstone screen front with columns and volutes, tower with a dark bell-shaped dome. */
function trogen(): THREE.Object3D {
  const p: Parts = [];
  const [sand, pale, white, roofC] = [0x9f947e, 0xb5aa94, 0xe2dfd5, 0x5f4538];
  const plan: P2[] = [
    [-8.6, 13.4],
    [9.4, 13.4],
    [9.4, -9],
    [5.4, -14],
    [3.6, -17.2],
    [-3, -17.2],
    [-5, -14],
    [-8.6, -9],
  ];
  p.push(walls(plan, -4, 12, white), walls(plan, -4, 0.8, STONE));
  const eaves = plan.map(([x, z]): P2 => [x + Math.sign(x) * 0.6, z < 0 ? z - 0.5 : z]);
  p.push(
    roof(
      eaves,
      11.9,
      [
        [0.4, 13.4],
        [0.4, -12.5],
      ],
      20,
      roofC,
    ),
  );
  const light = () => archWindow(1.9, 6.4, pale, PAINT.glass, 0xe4e1d8);
  for (let i = 0; i < 4; i++) p.push(...put(light(), 9.4, 3.2, 10 - i * 5.3, EAST));
  for (let i = 0; i < 3; i++) p.push(...put(light(), -8.6, 3.2, 10 - i * 5.3, WEST));
  p.push(...put(light(), 0.3, 3.2, -17.2, BACK), ...put(light(), 7.4, 3.2, -11.5, 129));
  // the front: outline with volutes, three storeys of columns, pediment
  const half: P2[] = [
    [10, 0],
    [10, 12.4],
    [9.7, 13.4],
    [8.4, 13.7],
    [7.1, 14.7],
    [6.3, 16.2],
    [6, 17.9],
    [6.5, 18.2],
  ];
  const outline: P2[] = [
    ...half.map(([x, y]): P2 => [x, y - (y ? 0 : 4)]),
    [0, 22],
    ...half
      .slice()
      .reverse()
      .map(([x, y]): P2 => [-x, y - (y ? 0 : 4)]),
  ];
  const f: Parts = [slab(outline, 0.8, sand)];
  for (const sx of [-1, 1]) {
    // coping along volute and pediment
    for (let i = 2; i < half.length - 1; i++) {
      const [a, b] = [half[i - 1]!, half[i]!];
      f.push(bar([sx * a[0], a[1], -0.1], [sx * b[0], b[1], -0.1], 0.26, pale));
    }
    f.push(bar([sx * 6.7, 18.2, 0], [0, 22.1, 0], 0.3, pale));
    f.push(box(4, 0.6, 1.3, pale).translate(sx * 8.3, 12, 0));
    f.push(box(1, 12, 0.2, pale).translate(sx * 9.45, 0, 0.06));
  }
  f.push(box(21, 4.8, 0.3, STONE).translate(0, -4, 0.1));
  for (const [y, h, r] of [
    [0.6, 4.7, 0.42],
    [6, 5, 0.38],
    [11.7, 5.3, 0.34],
  ] as const) {
    for (const x of [-4.9, -2, 2, 4.9])
      f.push(
        column(r, r * 0.86, h - 0.7, pale, 12).translate(x, y + 0.35, 0.55),
        box(r * 2.5, 0.35, 1, pale).translate(x, y, 0.45),
        box(r * 2.5, 0.35, 1, pale).translate(x, y + h - 0.35, 0.45),
      );
    f.push(
      box(11.6, 0.35, 1.1, sand).translate(0, y + h, 0.4),
      box(12.2, 0.3, 1.5, pale).translate(0, y + h + 0.32, 0.4),
    );
  }
  const urn: P2[] = [
    [0.3, 0],
    [0.22, 0.35],
    [0.48, 0.8],
    [0.42, 1.15],
    [0.2, 1.4],
    [0.05, 1.75],
  ];
  for (const x of [-4.9, -2, 2, 4.9]) f.push(spire(urn, 8, pale).translate(x, 17.6, 0.7));
  f.push(box(0.7, 0.8, 0.7, pale).translate(0, 21.9, 0), spire(urn, 8, pale).translate(0, 22.6, 0));
  // windows, portal and two oval lights
  const bright = (h: number) => archWindow(1.4, h, pale, 0x56636c, 0xe4e1d8);
  f.push(...put(bright(3.3), 0, 6.9, 0.02), ...put(bright(2.9), 0, 12.5, 0.02));
  f.push(
    plate(arch(2.9, 4.5), 0.2, pale).translate(0, 0.2, 0.1),
    plate(arch(1.9, 3.8), 0.2, 0x4e2c19).translate(0, 0.2, 0.18),
  );
  f.push(plate(arch(1.9, 0.96), 0.1, 0x3c4a50).translate(0, 3.05, 0.24));
  for (const sx of [-1, 1])
    f.push(
      disc(1, pale, 0.02, 20)
        .scale(0.9, 1.2, 1)
        .translate(sx * 3.45, 3, 0),
      disc(0.72, 0x56636c, 0.08, 20)
        .scale(0.9, 1.2, 1)
        .translate(sx * 3.45, 3, 0),
      box(0.08, 1.6, 0.05, 0xe4e1d8).translate(sx * 3.45, 2.2, 0.18),
      box(1.2, 0.08, 0.05, 0xe4e1d8).translate(sx * 3.45, 2.95, 0.19),
    );
  // curved steps
  for (let i = 0; i < 3; i++)
    f.push(column(3.9 - i * 0.55, 3.9 - i * 0.55, 1.2 + i * 0.16, STONE, 24).translate(0, -1, 0.1));
  p.push(...put(f, 0.2, 0, 14.15));
  // tower
  const H = 3.75;
  const t: Parts = [
    box(2 * H, 25.5, 2 * H, white).translate(0, -4, 0),
    box(2 * H + 0.15, 9, 2 * H + 0.15, pale).translate(0, 21.5, 0),
    ...[0.4, 8, 15.2, 21.3].map((y) => box(2 * H + 0.35, 0.35, 2 * H + 0.35, pale).translate(0, y, 0)),
    box(2 * H + 0.9, 0.45, 2 * H + 0.9, pale).translate(0, 30.1, 0),
    ...[-1, 1].flatMap((sx) =>
      [-1, 1].map((sz) => box(1, 25, 1, pale).translate(sx * (H - 0.4), -3.5, sz * (H - 0.4))),
    ),
    ...around(0, 0, H, () => [
      ...[-1.25, 1.25].flatMap((x) => [
        ...put(archWindow(1.7, 4, sand, 0x2c3b36), x, 22.7, 0.08),
        ...repeat(5, (i) => box(1.5, 0.12, 0.12, 0x49615a).translate(x, 23.2 + i * 0.55, 0.24)),
      ]),
      // the cornice arches over the clock
      plate(arch(3.4, 3.7, 12), 0.9, pale).translate(0, 27.6, 0.45),
      ...put(clock(1.35, 0x2f5a4a, PAINT.gold), 0, 29.35, 0.45),
      box(0.45, 1, 0.45, pale).translate(0, 31.2, 0.2),
      plate(arch(0.6, 1.4), 0.2, PAINT.glass).translate(0, 17.6, 0.08),
      plate(arch(0.6, 1.4), 0.2, PAINT.glass).translate(0, 11, 0.08),
    ]),
    spire(
      [
        [4.1, 30.5],
        [3.95, 31.4],
        [3.55, 32.5],
        [2.8, 33.5],
        [1.6, 34.3],
        [0.7, 35],
        [0.25, 36.2],
        [0.15, 38],
      ],
      8,
      0x2f3236,
    ),
    ...finial(37.9, 2.7),
  ];
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      t.push(bar([sx * 3.7, 30.2, sz * 3.7], [sx * 4.6, 30.5, sz * 4.6], 0.12, 0x2f3236));
  p.push(...put(t, -7.85, 0, -11.4));
  // the double palace on the left side of the square, its front towards the square
  p.push(...put(palace(), TROGEN_PALACE[0], 0, TROGEN_PALACE[1], 234 - 151.3));
  return shifted(model(p), 234, 14, 0);
}

/** Church of Bühler: white hall on a lawn, tower with red clocks, copper onion and lantern. */
function buehler(): THREE.Object3D {
  const p: Parts = [];
  const [white, stone, copper] = [0xe4e1d7, 0xcabf9f, 0x456659];
  const plan: P2[] = [
    [-3.9, 14.6],
    [8.3, 14.6],
    [8.3, -3.6],
    [9.1, -4.6],
    [6.6, -9],
    [3.4, -10.9],
    [-1, -10.9],
    [-3.9, -6],
  ];
  p.push(walls(plan, -4, 7.6, white), walls(plan, -4, 0.4, STONE));
  const eaves = plan.map(([x, z]): P2 => [
    x + (x > 2.2 ? 0.6 : -0.6),
    z < -5 ? z - 0.5 : z > 0 ? z + 0.4 : z,
  ]);
  p.push(
    walls(
      plan.map(([x, z]): P2 => [x + (x > 2.2 ? 0.2 : -0.2), z < -5 ? z - 0.2 : z]),
      7.2,
      7.5,
      stone,
    ),
  );
  p.push(
    roof(
      eaves,
      7.5,
      [
        [2.2, 15],
        [2.2, -5.2],
      ],
      15.1,
      0x664232,
    ),
  );
  p.push(
    slab(
      [
        [-6.1, 6],
        [6.1, 6],
        [6.1, 7.6],
        [0, 14.7],
        [-6.1, 7.6],
      ],
      0.3,
      white,
    ).translate(2.2, 0, 15.1),
  );
  const tall = () => archWindow(1.35, 4.4, stone, PAINT.glass, 0xefede6);
  for (const z of [12.2, 9, 3.4, -0.2]) p.push(...put(tall(), 8.3, 1.8, z, EAST));
  for (const z of [12, 8, 4]) p.push(...put(tall(), -3.9, 1.8, z, WEST));
  p.push(
    ...put(tall(), 7.85, 1.8, -6.8, 120),
    ...put(tall(), 5, 1.8, -9.95, 149),
    ...put(tall(), 1.2, 1.8, -10.9, BACK),
  );
  for (const x of [-1.6, 6]) p.push(...put(tall(), x, 1.8, 14.95));
  p.push(...put(archWindow(1.6, 2.6, stone), 2.2, 8.6, 15.1));
  // side door and west porch
  p.push(
    ...put(
      [
        box(2, 3, 0.2, stone).translate(0, 0, 0),
        box(1.3, 2.5, 0.2, 0x8a4f22).translate(0, 0.1, 0.08),
        slab(
          [
            [-1.3, 3],
            [1.3, 3],
            [0, 3.8],
          ],
          0.4,
          stone,
        ).translate(0, 0, 0.25),
        box(2.6, 1.4, 2.4, STONE).translate(0, -1.4, 1.2),
      ],
      8.3,
      0.2,
      1.6,
      EAST,
    ),
  );
  p.push(box(9, 7, 2.6, white).translate(2.2, -4, 16.2));
  p.push(
    faces(
      [
        [
          [-2.8, 2.9, 17.8],
          [7.2, 2.9, 17.8],
          [7.2, 4.4, 14.9],
          [-2.8, 4.4, 14.9],
        ],
      ],
      0x664232,
    ),
    ...put(archWindow(1.8, 2.4, stone, 0x5a351d), 2.2, -0.2, 17.5),
  );
  // tower
  const H = 3.65;
  const t: Parts = [
    box(2 * H, 29.4, 2 * H, white).translate(0, -4, 0),
    box(2 * H + 0.2, 5, 2 * H + 0.2, stone).translate(0, -4, 0),
    ...[8.5, 17].map((y) => box(2 * H + 0.3, 0.35, 2 * H + 0.3, stone).translate(0, y, 0)),
    ...[-1, 1].flatMap((sx) =>
      [-1, 1].map((sz) => box(1, 25, 1, stone).translate(sx * (H - 0.42), 0.5, sz * (H - 0.42))),
    ),
    ...[-1, 1].flatMap((sx) =>
      [-1, 1].map((sz) => box(1.7, 0.6, 1.7, stone).translate(sx * (H - 0.35), 25.2, sz * (H - 0.35))),
    ),
    ...around(0, 0, H, () => [
      ...[-1.05, 1.05].flatMap((x) => put(archWindow(1.25, 3.2, stone, 0x2b2a28), x, 19.3, 0)),
      // round hood over the clock, breaking the cornice
      plate(arch(4, 4.9, 16), 1, stone).translate(0, 23.4, 0.35),
      plate(arch(3.4, 4.5, 16), 0.3, white).translate(0, 23.5, 0.42),
      ...put(
        [
          disc(1.5, 0x232322, 0.04, 32),
          disc(0.95, 0xa82a1c, 0.1, 24),
          ...clock(1.5, 0x232322, PAINT.gold)
            .slice(1)
            .map((g) => g.translate(0, 0, 0.02)),
        ],
        0,
        26.5,
        0.38,
      ),
      plate(arch(0.55, 1.5), 0.2, PAINT.glass).translate(0, 13, 0.06),
    ]),
    spire(
      [
        [3.5, 25.6],
        [3.2, 27.2],
        [3, 28],
        [3.45, 28.8],
        [3.6, 29.9],
        [3.4, 31],
        [2.6, 32],
        [1.5, 32.6],
        [1.35, 33.1],
      ],
      8,
      copper,
    ),
    column(0.85, 0.85, 3, 0x26302d, 8).translate(0, 32.9, 0),
    ...repeat(8, (i) => {
      const a = (i + 0.5) * 45 * DEG;
      return box(0.24, 2.7, 0.24, copper).translate(Math.sin(a) * 1.12, 33, Math.cos(a) * 1.12);
    }),
    spire(
      [
        [1.5, 35.5],
        [1.2, 35.9],
        [1.3, 36.5],
        [1.15, 37.2],
        [0.5, 37.8],
        [0.15, 38.6],
        [0.08, 39.2],
      ],
      8,
      copper,
    ),
    ...finial(39, 2.8),
  ];
  p.push(...put(t, -6.5, 0, -4.4));
  return model(p);
}

export const LANDMARKS: RouteLandmark[] = [
  {
    name: 'Hotel Säntis am Landsgemeindeplatz',
    e: 2748825,
    n: 1244193,
    facing: 180,
    replaceM: 12,
    clearM: 15,
    overRoad: true,
    build: saentis,
  },
  {
    name: 'Wallfahrtskirche Maria Hilf Haslen',
    e: 2745634,
    n: 1248312,
    facing: 175.5,
    replaceM: 33.3,
    build: haslen,
  },
  {
    name: 'Reformierte Kirche Teufen',
    e: 2747134,
    n: 1250622,
    facing: 177.5,
    replaceM: 20,
    clearM: 24,
    build: teufen,
  },
  {
    name: 'Landsgemeindeplatz Trogen: Kirche und Zellweger-Palast',
    e: 2752944,
    n: 1252798,
    facing: 234,
    replaceM: 21.5,
    clearM: 30,
    build: trogen,
  },
  {
    name: 'Reformierte Kirche Bühler',
    e: 2750069,
    n: 1248857,
    facing: 244.5,
    replaceM: 17,
    clearM: 22,
    build: buehler,
  },
  {
    name: 'Pfarrkirche St. Mauritius',
    e: 2749026,
    n: 1244115,
    facing: 173.1,
    replaceM: 31,
    build: mauritius,
  },
];
