/** Albispass – Türlersee – Buchenegg: village churches, the towers on the Albis ridge, the inns on the pass. */
import * as THREE from 'three';
import { bar, box, column, gable, hip, model, paint, PAINT, repeat, slab } from './kit';
import type { RouteLandmark } from './types';

type Geo = THREE.BufferGeometry;
type P2 = readonly [number, number];
type P3 = readonly [number, number, number];

/** Flat polygons (fans) in space. */
function faces(polys: readonly (readonly P3[])[], colour: THREE.ColorRepresentation): Geo {
  const v: number[] = [];
  for (const p of polys) for (let i = 1; i < p.length - 1; i++) v.push(...p[0]!, ...p[i]!, ...p[i + 1]!);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  return paint(g, colour);
}

/** Upright prism over an outline in the ground plane ([x, z]). */
const prism = (outline: readonly P2[], h: number, colour: THREE.ColorRepresentation): Geo =>
  slab(
    outline.map(([x, z]): P2 => [x, -z]),
    h,
    colour,
  )
    .rotateX(-Math.PI / 2)
    .translate(0, h, 0);

/** Outline in the z/y plane (symmetric) pulled along x from x0 to x1. */
const alongX = (outline: readonly P2[], x0: number, x1: number, colour: THREE.ColorRepresentation): Geo =>
  slab(outline, x1 - x0, colour)
    .rotateY(Math.PI / 2)
    .translate(x1, 0, 0);

interface House {
  x0: number;
  x1: number;
  /** Half width. */
  hw: number;
  eaves: number;
  ridge: number;
  walls: THREE.ColorRepresentation;
  roof: THREE.ColorRepresentation;
  /** Overhang at the eaves and at the gables. */
  over?: number;
  verge?: number;
  /** Flatter foot of the roof, as on old houses. */
  kick?: boolean;
}

/** House with its ridge along x: walls with gables and a roof that stands over them. */
function house({ x0, x1, hw, eaves, ridge, walls, roof, over = 0.6, verge = 0.4, kick }: House): Geo[] {
  const t = 0.3;
  const slope = (ridge - eaves) / hw;
  const edge: P2[] = kick
    ? [
        [hw + over, eaves - over * slope * 0.5],
        [hw - 1.1, eaves + 1.1 * slope * 0.95],
      ]
    : [[hw + over, eaves - over * slope]];
  const mirror = (l: readonly P2[]): P2[] => l.map(([x, y]): P2 => [-x, y]).reverse();
  const top: P2[] = [...edge, [0, ridge], ...mirror(edge)];
  const under = [...top].reverse().map(([x, y]): P2 => [x, y - t]);
  return [
    alongX(
      [
        [-hw, -2.5],
        [hw, -2.5],
        [hw, eaves - t],
        [0, ridge - t - 0.05],
        [-hw, eaves - t],
      ],
      x0,
      x1,
      walls,
    ),
    alongX([...top, ...under], x0 - verge, x1 + verge, roof),
  ];
}

/** Round-arched window or door, its front at z = 0. */
function arched(
  w: number,
  h: number,
  colour: THREE.ColorRepresentation,
  frame?: THREE.ColorRepresentation,
): Geo[] {
  const shape = (r: number, foot: number, top: number): P2[] => [
    [-r, foot],
    [r, foot],
    ...Array.from({ length: 9 }, (_, i): P2 => {
      const a = (i / 8) * Math.PI;
      return [r * Math.cos(a), top - r + r * Math.sin(a)];
    }),
  ];
  const out = [slab(shape(w / 2, 0, h), 0.2, colour)];
  if (frame) out.push(slab(shape(w / 2 + 0.18, -0.15, h + 0.18), 0.2, frame).translate(0, 0, -0.05));
  return out;
}

/** Moves parts together. */
const put = (parts: Geo[], x: number, y: number, z: number, turn = 0): Geo[] =>
  parts.map((g) => g.rotateY(turn).translate(x, y, z));

interface Spire {
  w: number;
  /** Heights: lower end of the shaft, its eaves, top of the four small gables, tip of the spire. */
  foot: number;
  eaves: number;
  apex: number;
  tip: number;
  walls: THREE.ColorRepresentation;
  roof: THREE.ColorRepresentation;
  trim: THREE.ColorRepresentation;
  dial: THREE.ColorRepresentation;
  dialRing: THREE.ColorRepresentation;
  dialR: number;
}

/** Church tower with four small gables, a clock in each, and a slender spire with ball and vane. */
function spireTower(s: Spire): Geo[] {
  const { w, eaves, apex, tip } = s;
  const rise = apex - eaves;
  const h = w / 2;
  const out: Geo[] = [
    box(w, eaves - s.foot, w, s.walls).translate(0, s.foot, 0),
    gable(w + 0.5, rise, w + 0.5, s.roof).translate(0, eaves, 0),
    gable(w + 0.5, rise, w + 0.5, s.roof)
      .rotateY(Math.PI / 2)
      .translate(0, eaves, 0),
    // foot of the spire over the corners, then its octagonal needle
    column((h + 0.3) * Math.SQRT2, w * 0.3 * Math.SQRT2, rise * 1.15, s.roof, 4)
      .rotateY(Math.PI / 4)
      .translate(0, eaves, 0),
    column(w * 0.34, 0.09, tip - eaves - rise, s.roof, 8).translate(0, eaves + rise, 0),
    bar([0, tip - 0.3, 0], [0, tip + 2.4, 0], 0.06, PAINT.steel, 5),
    paint(new THREE.SphereGeometry(0.32, 10, 8), PAINT.gold).translate(0, tip + 0.5, 0),
    box(0.75, 0.4, 0.05, PAINT.gold).translate(0.38, tip + 1.8, 0),
  ];
  for (let k = 0; k < 4; k++) {
    const front = h + 0.3;
    const y = eaves + rise * 0.1;
    const disc = (r: number, c: THREE.ColorRepresentation, z: number) =>
      column(r, r, 0.1, c, 24)
        .rotateX(Math.PI / 2)
        .translate(0, y, z);
    const side: Geo[] = [
      slab(
        [
          [-h, 0],
          [h, 0],
          [0, rise * (h / (h + 0.25))],
        ],
        0.2,
        s.walls,
      ).translate(0, eaves - 0.02, front),
      box(w, 0.4, 0.3, s.walls).translate(0, eaves - 0.4, h + 0.14),
      bar([-h - 0.3, eaves - 0.1, front + 0.02], [0, apex + 0.1, front + 0.02], 0.13, s.trim, 4),
      bar([h + 0.3, eaves - 0.1, front + 0.02], [0, apex + 0.1, front + 0.02], 0.13, s.trim, 4),
      disc(s.dialR, s.dialRing, front + 0.02),
      disc(s.dialR * 0.66, s.dial, front + 0.08),
      ...repeat(12, (i) =>
        box(0.11, s.dialR * 0.24, 0.05, PAINT.gold)
          .translate(0, s.dialR * 0.71, 0)
          .rotateZ((i * Math.PI) / 6)
          .translate(0, y, front + 0.16),
      ),
      bar([0, y, front + 0.24], [s.dialR * 0.5, y + s.dialR * 0.3, front + 0.24], 0.06, PAINT.gold, 4),
      bar([0, y, front + 0.24], [-s.dialR * 0.2, y + s.dialR * 0.8, front + 0.24], 0.05, PAINT.gold, 4),
      // belfry opening with louvres
      ...put(arched(w * 0.3, 1.9, PAINT.glass, s.trim), 0, y - s.dialR - 2.3, h + 0.08),
    ];
    out.push(...put(side, 0, 0, 0, (k * Math.PI) / 2));
  }
  return out;
}

/** Tapering lattice tower with `n` legs; `r(y)` is the distance of a leg from the axis. */
function lattice(
  n: number,
  levels: readonly number[],
  r: (y: number) => number,
  turn: number,
  leg: number,
  brace: number,
  colour: THREE.ColorRepresentation,
): Geo[] {
  const at = (k: number, y: number): P3 => {
    const a = turn + (k * 2 * Math.PI) / n;
    return [r(y) * Math.sin(a), y, r(y) * Math.cos(a)];
  };
  const out: Geo[] = [];
  for (let i = 0; i + 1 < levels.length; i++) {
    const [y0, y1] = [levels[i]!, levels[i + 1]!];
    for (let k = 0; k < n; k++) {
      out.push(bar(at(k, y0), at(k, y1), leg, colour, 6));
      out.push(bar(at(k, Math.max(y0, 0)), at(k + 1, y1), brace, colour, 4));
      out.push(bar(at(k + 1, Math.max(y0, 0)), at(k, y1), brace, colour, 4));
      out.push(bar(at(k, y1), at(k + 1, y1), brace, colour, 4));
    }
  }
  return out;
}

const range = (from: number, to: number, n: number): number[] =>
  Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);

/** Railing around a polygon ([x, z]): posts and two rails. */
const railing = (pts: readonly P2[], y: number, h: number, colour: THREE.ColorRepresentation): Geo[] =>
  pts.flatMap(([x, z], i) => {
    const [u, w] = pts[(i + 1) % pts.length]!;
    return [
      bar([x, y, z], [x, y + h, z], 0.06, colour, 4),
      bar([x, y + h, z], [u, y + h, w], 0.06, colour, 4),
      bar([x, y + h / 2, z], [u, y + h / 2, w], 0.04, colour, 4),
    ];
  });

/** White nave with a three-sided choir, grey tower with blue clocks and a copper spire. The choir looks to +x. */
function kircheLangnau(): THREE.Object3D {
  const z0 = -0.45;
  const [hw, eaves, ridge] = [7.4, 7.8, 15];
  const tile = 0x6a5343;
  const choir = (o: number): P2[] => [
    [9.3, hw + o],
    [9.5 + o * 0.4, hw + o],
    [13.4 + o, 2.9 + o * 0.4],
    [13.4 + o, -2.9 - o * 0.4],
    [9.5 + o * 0.4, -hw - o],
    [9.3, -hw - o],
  ];
  const rim = choir(0.6).map(([x, z]): P3 => [x, eaves - 0.28, z]);
  const top: P3 = [9.3, ridge, 0];
  const windowOn = (x: number, z: number, turn: number) =>
    put(arched(1.35, 4, 0x46555e, 0xa9a89f), x, 2.6, z, turn);
  const slant = Math.atan2(4.5, 3.9);
  const parts = [
    ...house({
      x0: -11.3,
      x1: 9.4,
      hw,
      eaves,
      ridge,
      walls: PAINT.white,
      roof: tile,
      kick: true,
      verge: 0.3,
    }),
    prism(choir(0), 10.1, PAINT.white).translate(0, -2.5, 0),
    prism(choir(0.55), 0.3, PAINT.darkWood).translate(0, eaves - 0.62, 0),
    faces(
      rim.slice(0, -1).map((p, i) => [p, rim[i + 1]!, top]),
      tile,
    ),
    ...[-7.2, -1.2, 4.8].flatMap((x) => [...windowOn(x, hw + 0.1, 0), ...windowOn(x, -hw - 0.1, Math.PI)]),
    ...windowOn(13.5, 0, Math.PI / 2),
    ...windowOn(11.52, 5.22, slant),
    ...windowOn(11.52, -5.22, Math.PI - slant),
    // west gable: two round windows and the porch
    ...[6.2, 10.4].map((y) =>
      column(0.55, 0.55, 0.15, PAINT.glass, 14)
        .rotateZ(Math.PI / 2)
        .translate(-11.25, y, 0),
    ),
    ...put(arched(1.7, 2.9, PAINT.wood), -11.38, 0, 0, -Math.PI / 2),
    gable(2.4, 1.3, 4.4, tile).translate(-12.5, 3.2, 0),
    ...[-1.8, 1.8].map((z) => box(0.3, 5.2, 0.3, PAINT.darkWood).translate(-13.3, -2, z)),
    ...put(
      spireTower({
        w: 4.35,
        foot: 9,
        eaves: 18.3,
        apex: 20.8,
        tip: 25.6,
        walls: 0xa5a8ab,
        roof: 0x5c8577,
        trim: 0x4f5a5a,
        dial: 0x2a78b8,
        dialRing: 0x17191c,
        dialR: 1.2,
      }),
      7.05,
      0,
      0,
    ),
  ];
  return model(put(parts, 0, 0, z0));
}

/** White nave under a large brown roof; shingled ridge tower with four clocks and a needle spire over the choir. */
function kircheAeugst(): THREE.Object3D {
  const tile = 0x5f4b3c;
  const shingle = 0x54412f;
  const walls = PAINT.white;
  const windows = (x: number, z: number, h: number) => [
    ...put(arched(1.2, h, 0x35424b, 0xa9a498), x, 2, z + 0.1),
    ...put(arched(1.2, h, 0x35424b, 0xa9a498), x, 2, -z - 0.1, Math.PI),
  ];
  return model([
    ...house({
      x0: -11.5,
      x1: 7.3,
      hw: 5.65,
      eaves: 6.3,
      ridge: 13,
      walls,
      roof: tile,
      kick: true,
      over: 0.7,
    }),
    ...house({ x0: 7, x1: 13.3, hw: 4.5, eaves: 6.3, ridge: 12.6, walls, roof: tile, kick: true }),
    ...[-8, -3.2, 1.6].flatMap((x) => windows(x, 5.65, 3.2)),
    ...windows(10.6, 4.5, 3.2),
    ...put(arched(1.2, 3.4, 0x35424b, 0xa9a498), 13.4, 2.2, 0, Math.PI / 2),
    // south-west gable: door under a small roof, round window
    ...put(arched(1.7, 2.8, PAINT.wood, 0xa9a498), -11.6, 0, 0, -Math.PI / 2),
    hip(1.8, 1, 3.6, 0, tile).translate(-12.4, 3.3, 0),
    ...[-1.4, 1.4].map((z) => box(0.22, 5.3, 0.22, PAINT.darkWood).translate(-13.1, -2, z)),
    column(0.6, 0.6, 0.15, PAINT.glass, 14)
      .rotateZ(Math.PI / 2)
      .translate(-11.45, 8.2, 0),
    ...put(
      spireTower({
        w: 3.7,
        foot: 9,
        eaves: 15.7,
        apex: 17.9,
        tip: 24,
        walls: shingle,
        roof: 0x5f5349,
        trim: PAINT.darkWood,
        dial: 0xd8d4c6,
        dialRing: 0x1d2a44,
        dialR: 1.05,
      }),
      8.1,
      0,
      -0.3,
    ),
  ]);
}

/** Inn on the top of the pass: two low white wings with flat-pitched dark roofs, solar panels, sun terrace. */
function restaurantAlbis(): THREE.Object3D {
  const roof = 0x4a3f39;
  const panel = 0x14181d;
  const windowAt = (w: number, h: number) => [
    box(w, h, 0.14, 0x6a5c50),
    box(w - 0.25, h - 0.25, 0.14, PAINT.glass).translate(0, 0.12, 0.05),
  ];
  // front wing: the ridge stands off the middle, the gable looks to the road
  const [left, right, apex] = [-5.5, 8, -1.4];
  const [yl, yr, ya] = [5.9, 5.1, 7.2];
  const front: P2[] = [
    [left, -3],
    [right, -3],
    [right, yr - 0.25],
    [apex, ya - 0.3],
    [left, yl - 0.25],
  ];
  const down = (ya - yr) / (right - apex);
  const up = (ya - yl) / (apex - left);
  const cover: P2[] = [
    [left - 0.7, yl - 0.7 * up],
    [left - 0.7, yl - 0.7 * up - 0.3],
    [apex, ya - 0.3],
    [right + 0.7, yr - 0.7 * down - 0.3],
    [right + 0.7, yr - 0.7 * down],
    [apex, ya],
  ];
  const wing = [
    ...house({
      x0: -5.4,
      x1: 5.8,
      hw: 7.6,
      eaves: 5.3,
      ridge: 7.7,
      walls: PAINT.white,
      roof,
      over: 0.5,
    }),
    ...[1, -1].map((side) =>
      box(9.4, 0.1, 5.4, panel)
        .rotateX(side * Math.atan2(2.4, 7.6))
        .translate(-0.2, 7.7 - (3.7 * 2.4) / 7.6, side * 3.7),
    ),
    ...[-4.5, -1.5, 1.5, 4.5].flatMap((z) => put(windowAt(1.6, 1.4), -5.45, 3.3, z, -Math.PI / 2)),
  ];
  return model([
    slab(front, 11.2, PAINT.white).translate(0, 0, 6.2),
    slab([...cover].reverse(), 12.2, roof).translate(0, 0, 7),
    ...put(wing, 0.95, 0, -7.1, -1.17),
    box(6.4, 0.1, 7.6, panel)
      .rotateZ(-Math.atan(down))
      .translate(3.4, ya - (3.4 - apex) * down + 0.02, 1.3),
    box(1.7, 0.1, 5, panel)
      .rotateZ(Math.atan(up))
      .translate(-3.2, ya - (apex + 3.2) * up + 0.02, 1.6),
    column(0.3, 0.3, 1.7, 0x8b8c8a, 8).translate(0.2, 6.4, -3.2),
    // gable: upper windows, row of restaurant windows, door
    ...[-3.6, 0.6, 3].flatMap((x) => put(windowAt(1.5, 1.4), x, 3.7, 6.27)),
    ...[-4.1, -1.9, 0.3, 6.3].flatMap((x) => put(windowAt(1.8, 1.7), x, 0.8, 6.27)),
    box(1.5, 2.3, 0.16, PAINT.wood).translate(3.3, 0, 6.26),
    ...[-2, 1, 4].flatMap((z) => put(windowAt(1.6, 1.5), 8.07, 2.9, z - 0.8, Math.PI / 2)),
    // entrance canopy on posts
    box(4.6, 0.25, 4.6, roof).translate(4.8, 2.7, 9),
    ...[2.8, 6.8].map((x) => box(0.2, 5.5, 0.2, PAINT.wood).translate(x, -2.8, 11)),
    // terrace with its white frame, glass edge and awnings
    box(6, 2.7, 9.4, PAINT.concrete).translate(-8.6, -2.6, 1.4),
    ...[-11.4, -8.6, -5.8].flatMap((x) =>
      [-3.1, 1.4, 5.9].map((z) => box(0.14, 2.9, 0.14, PAINT.white).translate(x, 0, z)),
    ),
    ...[-3.1, 1.4, 5.9].map((z) => box(5.8, 0.16, 0.16, PAINT.white).translate(-8.6, 2.85, z)),
    box(0.16, 0.16, 9.2, PAINT.white).translate(-11.4, 2.85, 1.4),
    box(5.6, 0.07, 4.2, 0xd8d2c0).rotateZ(0.05).translate(-8.6, 3.08, -0.85),
    box(5.6, 0.07, 4.2, 0xd8d2c0).rotateZ(0.05).translate(-8.6, 3.08, 3.65),
    box(0.05, 1, 9, 0x9fb4bb).translate(-11.4, 0.1, 1.4),
    box(5.6, 1, 0.05, 0x9fb4bb).translate(-8.6, 0.1, 5.9),
    ...[-9.8, -7.4].flatMap((x) =>
      [-1.4, 1, 3.6].flatMap((z) => [
        column(0.5, 0.5, 0.06, PAINT.white, 10).translate(x, 0.75, z),
        box(0.1, 0.75, 0.1, PAINT.steel).translate(x, 0, z),
      ]),
    ),
  ]);
}

/** Weather radar: square steel lattice tower, white cabin and the white ball (48 m). */
function wetterradar(): THREE.Object3D {
  const r = (y: number) => (4.5 - (1.6 * Math.max(y, 0)) / 38) * Math.SQRT2;
  const deck: P2[] = [
    [-3.9, 3.9],
    [3.9, 3.9],
    [3.9, -3.9],
    [-3.9, -3.9],
  ];
  const white = 0xf0efea;
  const ball = new THREE.IcosahedronGeometry(3.15, 3);
  const spots = [new THREE.IcosahedronGeometry(3.17, 1)];
  const seams = new THREE.EdgesGeometry(spots[0]!).getAttribute('position');
  spots[0]!.dispose();
  return model([
    ...lattice(4, [-2, ...range(5, 38, 7)], r, Math.PI / 4, 0.26, 0.14, PAINT.steel),
    // stair shaft
    box(1.5, 38, 1.5, 0x767b80),
    box(6.2, 3.1, 6.2, white).translate(0, 38, 0),
    box(6.3, 0.25, 6.3, PAINT.steel).translate(0, 37.9, 0),
    box(7.8, 0.25, 7.8, PAINT.steel).translate(0, 41.1, 0),
    ...railing(deck, 41.3, 1.1, PAINT.steel),
    ...deck.map(([x, z]) => bar([x * 0.79, 39, z * 0.79], [x, 41.1, z], 0.1, PAINT.steel, 4)),
    column(2.5, 2.3, 0.9, white, 20).translate(0, 41.3, 0),
    paint(ball, white).translate(0, 44.8, 0),
    // joints between the panels of the ball
    ...repeat(seams.count / 2, (i) => {
      const end = (k: number): P3 => [seams.getX(k), seams.getY(k) + 44.8, seams.getZ(k)];
      const mid = new THREE.Vector3()
        .addVectors(new THREE.Vector3(...end(2 * i)), new THREE.Vector3(...end(2 * i + 1)))
        .multiplyScalar(0.5)
        .sub(new THREE.Vector3(0, 44.8, 0))
        .setLength(3.17);
      const m: P3 = [mid.x, mid.y + 44.8, mid.z];
      return [bar(end(2 * i), m, 0.035, 0xb9bab6, 3), bar(m, end(2 * i + 1), 0.035, 0xb9bab6, 3)];
    }),
    ...deck.map(([x, z]) => bar([x, 42.2, z], [x * 1.05, 45, z * 1.05], 0.04, PAINT.steel, 4)),
    bar([0, 47.9, 0], [0, 49.4, 0], 0.05, PAINT.steel, 4),
  ]);
}

/** Lattice mast of 2021 (73 m) that took the place of the old television tower: three decks, red and grey pole. */
function sendemast(): THREE.Object3D {
  const r = (y: number) => (y < 38 ? 4.65 - (2.75 * Math.max(y, 0)) / 38 : 1.9) * Math.SQRT2;
  const octagon = (d: number): P2[] =>
    Array.from({ length: 8 }, (_, i): P2 => {
      const a = ((i + 0.5) * Math.PI) / 4;
      return [d * Math.sin(a), d * Math.cos(a)];
    });
  const steel = 0x80868b;
  return model([
    ...lattice(4, [-2, ...range(5, 38, 7), 42.5, 47, 51, 54.6], r, Math.PI / 4, 0.24, 0.13, steel),
    box(1, 54, 1, 0x666b70),
    ...[39.5, 47].flatMap((y) => [
      prism(octagon(4.7), 0.3, steel).translate(0, y, 0),
      ...railing(octagon(4.7), y + 0.3, 1.1, steel),
      ...octagon(4.6).map(([x, z]) => bar([x * 0.5, y - 2.5, z * 0.5], [x, y, z], 0.08, steel, 4)),
    ]),
    prism(octagon(5), 0.5, 0x5b6065).translate(0, 54.6, 0),
    ...octagon(4.7).map(([x, z]) => bar([x, 39.6, z], [x, 54.6, z], 0.07, steel, 4)),
    // dishes on the lower deck
    ...[-0.5, 0.1, 0.7].map((a) =>
      column(1, 1, 0.8, PAINT.white, 16)
        .rotateX(Math.PI / 2)
        .translate(0, 41.3, 5)
        .rotateY(a),
    ),
    column(0.5, 0.5, 9.5, PAINT.red, 10).translate(0, 55, 0),
    column(0.27, 0.27, 7.4, PAINT.steel, 8).translate(0, 64.5, 0),
    bar([0, 71.8, 0], [0, 73.1, 0], 0.05, PAINT.steel, 4),
  ]);
}

/** The two inns on the pass: the barn with its orange roof and, across the lane, the white house with terrace. */
function buchenegg(): THREE.Object3D {
  const pane = (w: number, h: number) => [
    box(w, h, 0.12, 0xe9e7df),
    box(w - 0.2, h - 0.2, 0.12, PAINT.glass).translate(0, 0.1, 0.05),
  ];
  const shuttered = () => [
    ...pane(1, 1.25),
    ...[-0.78, 0.78].map((x) => box(0.5, 1.25, 0.1, 0x2f5a3c).translate(x, 0, 0.02)),
  ];

  // barn: built with its gable to +x, then turned so that the gable looks to the south-south-west
  const grey = 0x56483c;
  const orange = 0x8c4a31;
  const [hw, eaves, ridge] = [8, 3.9, 10.9];
  const slope = Math.atan2(ridge - eaves, hw);
  const barn = [
    ...house({ x0: -7.4, x1: 7.4, hw, eaves, ridge, walls: PAINT.white, roof: orange, over: 1, verge: 0.9 }),
    // boarded gable over the white ground floor
    slab(
      [
        [-hw + 0.1, 2.5],
        [hw - 0.1, 2.5],
        [hw - 0.1, eaves - 0.45],
        [0, ridge - 0.5],
        [-hw + 0.1, eaves - 0.45],
      ],
      0.25,
      grey,
    )
      .rotateY(Math.PI / 2)
      .translate(7.6, 0, 0),
    ...repeat(15, (i) => {
      const z = (i - 7) * 1.05;
      const h = ridge - 0.7 - (Math.abs(z) * (ridge - eaves)) / hw - 2.5;
      return box(0.08, h, 0.07, 0x3a2f27).translate(7.64, 2.5, z);
    }),
    ...[-1.7, 1.7].flatMap((z) => put(pane(0.9, 1.3), 7.68, 4, z, Math.PI / 2)),
    ...[-5.6, -2.8, 2.8, 5.6].flatMap((z) => put(pane(1.3, 1.1), 7.5, 0.9, z, Math.PI / 2)),
    ...put([box(1.4, 2.1, 0.12, PAINT.wood)], 7.5, 0, 0, Math.PI / 2),
    ...[-5, -2, 1, 4].flatMap((x) => [
      ...put(pane(1.4, 1.2), x, 1, hw + 0.08),
      ...put(pane(1.4, 1.2), x, 1, -hw - 0.08, Math.PI),
    ]),
    // dark snow hooks all over the tiles
    ...[1, -1].flatMap((side) =>
      repeat(36, (i) => {
        const u = 1.1 + Math.floor(i / 9) * 2.2;
        return box(0.3, 0.1, 0.22, 0x5b3222)
          .rotateX(side * slope)
          .translate(
            -7.2 + (i % 9) * 1.75 + (Math.floor(i / 9) % 2) * 0.8,
            ridge - u * Math.tan(slope) + 0.03,
            side * u,
          );
      }),
    ),
    column(0.25, 0.25, 1.5, 0x3b3f42, 8).translate(1.5, ridge - 3.5, -3.2),
  ];
  // lean-to against the back gable
  const leanTo = [
    alongX(
      [
        [0, -2.5],
        [6.4, -2.5],
        [6.4, 3.2],
        [0, 6],
      ],
      -7.8,
      7.8,
      grey,
    ),
    box(16.8, 0.25, 7.6, orange).rotateX(Math.atan2(2.8, 6.4)).translate(0, 4.5, 3.4),
  ];

  // white house: main part with two floors, lower gabled dining room in front of it (gables to the south)
  const brown = 0x4d3c33;
  const main = [
    ...house({
      x0: -4.7,
      x1: 7.9,
      hw: 6.35,
      eaves: 6.7,
      ridge: 9.8,
      walls: PAINT.white,
      roof: brown,
      over: 0.8,
      verge: 0.7,
    }),
    ...house({
      x0: -10.9,
      x1: -4.6,
      hw: 6.7,
      eaves: 3.8,
      ridge: 6.9,
      walls: PAINT.white,
      roof: brown,
      over: 0.6,
      verge: 0.6,
    }),
    // dormer to the east
    box(3, 1.5, 2.6, PAINT.white).translate(2.6, 7.3, 3.6),
    box(3.5, 0.18, 3.2, brown).translate(2.6, 8.8, 3.6),
  ].map((g) => g.rotateY(Math.PI / 2));
  const white = [
    ...main,
    ...[-1.1, 1.1].flatMap((x) => put(shuttered(), x, 7.35, 4.78)),
    // east side: two balconies with green fronts, windows
    ...[3.1].flatMap((y) => [
      box(1.3, 0.18, 7, PAINT.white).translate(6.9, y, -2.6),
      box(0.1, 0.9, 7, 0x2f5a3c).translate(7.5, y + 0.18, -2.6),
    ]),
    ...[-6, -3, 0].flatMap((z) => [
      ...put(pane(1.1, 1.3), 6.42, 3.9, z, Math.PI / 2),
      ...put(pane(1.6, 1.6), 6.42, 0.8, z, Math.PI / 2),
      ...put(shuttered(), -6.42, 3.9, z, -Math.PI / 2),
      ...put(pane(1.2, 1.4), -6.42, 0.9, z, -Math.PI / 2),
    ]),
    ...[-4.6, -2.3, 2.3, 4.6].flatMap((x) => put(pane(1.7, 1.7), x, 0.6, 11)),
    box(1.5, 2.3, 0.14, PAINT.wood).translate(0, 0, 10.98),
    // blue awnings over the terrace
    box(7, 0.08, 2.4, 0x1f4fb0).rotateX(0.3).translate(-2.4, 2.55, 12),
    box(2.4, 0.08, 5, 0x1f4fb0).rotateZ(-0.3).translate(7.7, 2.3, 7.4),
    // kitchen flues beside the front gable
    ...[2.9, 2.2].map((x) => column(0.22, 0.22, 4.6, 0x33302e, 8).translate(-x, 5.6, 5.6)),
    box(0.8, 1.6, 0.8, 0x8b5a44).translate(-1.6, 9, -3),
  ];
  const parasol = (x: number, z: number, c: number) => [
    bar([x, -1.5, z], [x, 2.7, z], 0.05, PAINT.white, 5),
    column(1.7, 0.05, 0.65, c, 8).translate(x, 2.2, z),
  ];
  const parts = [
    ...put(barn, -12.4, 0, 9.7, -Math.PI / 2 - 0.267),
    ...put(leanTo, -10.35, 0, 2.35, Math.PI - 0.267),
    ...put(white, 13.4, 0, 0),
    ...[11, 14, 17, 20].flatMap((x, i) =>
      parasol(x, 15 + (i % 2) * 2.4 - i * 0.7, i % 2 ? 0x1f5fa8 : 0x1f7a55),
    ),
    // little pavilion on the terrace
    ...[-1, 1].flatMap((x) =>
      [-1, 1].map((z) => box(0.2, 4, 0.2, PAINT.wood).translate(8 + x, -1.7, 15.5 + z)),
    ),
    hip(3.2, 1.2, 3.2, 0, brown).translate(8, 2.25, 15.5),
    // white pergola behind the house
    ...[22, 29].flatMap((x) =>
      [-9, -4.5, 0].map((z) => box(0.18, 4.5, 0.18, PAINT.white).translate(x, -1.7, z)),
    ),
    ...[-9, -4.5, 0].map((z) => box(7.2, 0.18, 0.18, PAINT.white).translate(25.5, 2.7, z)),
  ];
  // the origin lies north-west of the houses, so that the meadow before them stays open
  return model(put(parts, 15, 0, 7));
}

export const LANDMARKS: RouteLandmark[] = [
  {
    name: 'Reformierte Kirche Langnau am Albis',
    e: 2682896,
    n: 1238052,
    facing: 154.3,
    replaceM: 10,
    clearM: 78,
    build: kircheLangnau,
  },
  {
    name: 'Restaurant Albis, Albispass',
    e: 2681855,
    n: 1236742,
    facing: 151.4,
    replaceM: 13,
    clearM: 30,
    build: restaurantAlbis,
  },
  {
    name: 'Reformierte Kirche Aeugst am Albis',
    e: 2679424,
    n: 1235657,
    facing: 129,
    replaceM: 12,
    clearM: 40,
    build: kircheAeugst,
  },
  {
    name: 'Buchenegg',
    e: 2680870,
    n: 1238988,
    facing: 180,
    replaceM: 35,
    clearM: 58,
    build: buchenegg,
  },
  {
    name: 'Wetterradar Albis',
    e: 2681203.6,
    n: 1237603.6,
    facing: 207.5,
    replaceM: 4,
    clearM: 8,
    build: wetterradar,
  },
  {
    name: 'Sendemast Felsenegg',
    e: 2680713,
    n: 1240671,
    facing: 161.6,
    clearM: 9,
    build: sendemast,
  },
];
