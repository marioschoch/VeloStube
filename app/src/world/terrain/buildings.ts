/**
 * Buildings from real footprints (LV95 polygon + height + kind). Everything else is derived: neighbourhood, size,
 * altitude and seed pick one of a dozen Swiss building styles; footprints are split into wings with proper pitched
 * roofs; walls are divided into whole bays and floors that carry modules of the facade texture array
 * (tools/world-assets/facades.py). All buildings of a tile are one draw call with one shared material.
 *
 * Vertex attributes: `color` = paint colour (linear) + baked shade in alpha, `uv` in modules (1 = one bay / one
 * floor), `layer` = texture layer (+ 32: no per-window variation) + accent colour index / 16.
 */
import * as THREE from 'three';
import { SKY_GLSL, worldMaterial, worldUniforms } from '../atmosphere';
import { rng, valueNoise } from '../rng';
import { BUILDING_KIND, type Building } from './data';

export interface BuildingFrame {
  /** Ground height (m) at an LV95 point (terrain surface incl. the carved road corridor). */
  ground(e: number, n: number): number;
  /** World x / z of an LV95 E / N. */
  wx(e: number): number;
  wz(n: number): number;
  /** Distance (m) to the ridden road, Infinity if far away; front doors and shops face it. */
  roadDist?(e: number, n: number): number;
}

export interface BuildingStats {
  buildings: number;
  /** Buildings with a pitched roof. */
  gable: number;
  triangles: number;
}

export interface BuildingOptions {
  /** 0 = full detail, 1 = walls and roof shape only (same colours and windows). */
  lod?: 0 | 1;
  /** Neighbourhood of all buildings of the route; without it only `list` is considered. */
  context?: BuildingContext;
  /** Forces one style (test bench). */
  style?: BuildingStyle;
}

export const BUILDING_STYLES = [
  'chalet',
  'house',
  'oldTown',
  'riegel',
  'farm',
  'barn',
  'shed',
  'garage',
  'apartments',
  'villa',
  'office',
  'industrial',
  'church',
  'churchTower',
  'highRise',
  'greenhouse',
  'castle',
  'stack',
] as const;
export type BuildingStyle = (typeof BUILDING_STYLES)[number];

/** Glow of the windows, driven by the world's dusk. */
export const buildingUniforms = { uNight: worldUniforms.uDusk };

// ---------------------------------------------------------------- texture layers

/** Order of LAYERS in tools/world-assets/facades.py. */
const L = {
  plaster: 0,
  winShutter: 1,
  winFlowers: 2,
  winStone: 3,
  winModern: 4,
  glazing: 5,
  timber: 6,
  winTimber: 7,
  boards: 8,
  riegel: 9,
  winRiegel: 10,
  stone: 11,
  door: 12,
  shop: 13,
  garage: 14,
  barnDoor: 15,
  curtain: 16,
  corrugated: 17,
  winChurch: 18,
  clay: 19,
  shingle: 20,
  metal: 21,
  gravel: 22,
  trim: 23,
} as const;
const LAYER_COUNT = 24;
const TILE_PX = 256;
/** Linear albedo the paintable surfaces are rendered at (PAINT in facades.py). */
const PAINT_ALBEDO = 0.68;
const MODULE_M = 3;
/** Keeps a wall from varying its windows per cell. */
const FIXED = 32;
/** Strips of the trim layer (v range). */
const BALUSTRADE = [0.004, 0.375] as const;
const RAILING = [0.418, 0.728] as const;
const SOLAR = [0.768, 0.992] as const;

/** Shutters, doors, half-timbering. */
const ACCENTS = [
  0x3a5a41, 0x7a2f28, 0x5a7288, 0x573a26, 0xc4c0b5, 0x464b50, 0x66261d, 0xe8e4da, 0x8a9a80, 0x96642f,
  0x2f4e52, 0xb58a3c,
] as const;
const ACCENT = {
  green: 0,
  red: 1,
  blue: 2,
  brown: 3,
  grey: 4,
  anthracite: 5,
  oxblood: 6,
  white: 7,
  sage: 8,
  oak: 9,
  petrol: 10,
  ochre: 11,
} as const;

// ---------------------------------------------------------------- palettes (sRGB)

type Rgb = readonly [number, number, number];
const lin = (hex: number): Rgb => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
const pal = (...hex: number[]): readonly Rgb[] => hex.map(lin);

const PLASTER = pal(0xf3eee2, 0xf1e8d3, 0xf5f2ea, 0xeadcb8, 0xe8cfb4, 0xe4dccb, 0xd9dccd, 0xe9d7a8, 0xe0c4b2);
const PLASTER_OLD = pal(
  0xe6c98d,
  0xf0e6cf,
  0xdca886,
  0xd9b5a4,
  0xb9c2a6,
  0xeedcb0,
  0xb7c4c9,
  0xe9e2d4,
  0xd3a083,
  0xdfbf80,
  0xc9b59a,
);
const PLASTER_MODERN = pal(0xf2f0ea, 0xe7e4dc, 0xd6d2c8, 0xc9c1b2, 0xf5f4f0, 0xb5aea2, 0xdcd0bb);
const TIMBER = pal(0x9c6b43, 0x7f543a, 0xb07e4e, 0x6b4833, 0x8d6242, 0xbc8c5a);
const TIMBER_GREY = pal(0x8f8476, 0x7f6e5d, 0xa09484, 0x745d49, 0x927a62);
const ROOF_CLAY = pal(0x86594a, 0x7a5042, 0x936753, 0x6d4a40, 0x82604f, 0x9b705a);
const ROOF_DARK = pal(0x5c5753, 0x4e4a48, 0x6a5f57, 0x57504b);
const ROOF_SHINGLE = pal(0x6e655c, 0x7b7167, 0x5e5650, 0x857a6e);
const ROOF_METAL = pal(0x8d9396, 0x6f7679, 0x7e4a3a, 0xa3a7a6);
const CORRUGATED = pal(0xc3c8c8, 0x8fa0aa, 0xd8d6cc, 0x77858c, 0xa9b3a6, 0xb8b0a0);
const WHITE = lin(0xf1eee6);
const STONE = lin(0xc9c0ae);
const STONE_GREY = lin(0xb3afa4);
const CONCRETE = lin(0xb4b1a9);
const GOLD = lin(0xd8b04a);
const COPPER = lin(0x7fa392);
const SPIRE = pal(0x6f463b, 0x57504b, 0x65493e);
const SOFFIT_WOOD = lin(0x9a7550);

// ---------------------------------------------------------------- neighbourhood

const CTX_CELL = 40;
const ctxKey = (i: number, j: number) => (i + 200_000) * 400_009 + (j + 200_000);

function pointInPts(p: Float64Array, e: number, n: number): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const ni = p[i + 1]!;
    const nj = p[j + 1]!;
    if (ni > n !== nj > n && e < ((p[j]! - p[i]!) * (n - ni)) / (nj - ni) + p[i]!) inside = !inside;
  }
  return inside;
}

/** Spatial index over buildings: how densely built a place is, party walls, parts nested in other parts. */
export class BuildingContext {
  private readonly cells = new Map<number, number[]>();
  /** Number of centroids per cell. */
  private readonly density = new Map<number, number>();
  private readonly index = new Map<Building, number>();
  /** Per building: centroid E, N, area. */
  private readonly geo: Float64Array;
  /** Result of `surroundings`: share of the ground within 50 m that is built on, buildings on the 4 ha around. */
  coverage = 0;
  count = 0;

  constructor(private readonly all: readonly Building[]) {
    this.geo = new Float64Array(all.length * 3);
    for (let b = 0; b < all.length; b++) {
      const p = all[b]!.pts;
      let e0 = Infinity;
      let e1 = -Infinity;
      let n0 = Infinity;
      let n1 = -Infinity;
      let a = 0;
      let se = 0;
      let sn = 0;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const e = p[i]!;
        const n = p[i + 1]!;
        if (e < e0) e0 = e;
        if (e > e1) e1 = e;
        if (n < n0) n0 = n;
        if (n > n1) n1 = n;
        a += (p[j]! - p[0]!) * (n - p[1]!) - (e - p[0]!) * (p[j + 1]! - p[1]!);
        se += e;
        sn += n;
      }
      this.geo[b * 3] = (se * 2) / p.length;
      this.geo[b * 3 + 1] = (sn * 2) / p.length;
      this.geo[b * 3 + 2] = Math.abs(a / 2);
      this.index.set(all[b]!, b);
      const home = ctxKey(
        Math.floor(this.geo[b * 3]! / CTX_CELL),
        Math.floor(this.geo[b * 3 + 1]! / CTX_CELL),
      );
      this.density.set(home, (this.density.get(home) ?? 0) + 1);
      for (let i = Math.floor(e0 / CTX_CELL); i <= Math.floor(e1 / CTX_CELL); i++)
        for (let j = Math.floor(n0 / CTX_CELL); j <= Math.floor(n1 / CTX_CELL); j++) {
          const k = ctxKey(i, j);
          const list = this.cells.get(k);
          if (list) list.push(b);
          else this.cells.set(k, [b]);
        }
    }
  }

  /** Fills `coverage` and `count` for a point. */
  surroundings(e: number, n: number): void {
    const R = 50;
    let sum = 0;
    for (let i = Math.floor((e - R) / CTX_CELL); i <= Math.floor((e + R) / CTX_CELL); i++)
      for (let j = Math.floor((n - R) / CTX_CELL); j <= Math.floor((n + R) / CTX_CELL); j++) {
        const list = this.cells.get(ctxKey(i, j));
        if (!list) continue;
        for (const b of list) {
          const be = this.geo[b * 3]!;
          const bn = this.geo[b * 3 + 1]!;
          // count each building once, in the cell of its centroid
          if (Math.floor(be / CTX_CELL) !== i || Math.floor(bn / CTX_CELL) !== j) continue;
          if (Math.abs(be - e) > R || Math.abs(bn - n) > R) continue;
          sum += this.geo[b * 3 + 2]!;
        }
      }
    this.coverage = sum / (4 * R * R);
    this.count = 0;
    const ci = Math.floor(e / CTX_CELL);
    const cj = Math.floor(n / CTX_CELL);
    for (let i = ci - 2; i <= ci + 2; i++)
      for (let j = cj - 2; j <= cj + 2; j++) this.count += this.density.get(ctxKey(i, j)) ?? 0;
  }

  /** Height of the tallest other building standing at a point, 0 if none. */
  heightAt(e: number, n: number, self: Building): number {
    const list = this.cells.get(ctxKey(Math.floor(e / CTX_CELL), Math.floor(n / CTX_CELL)));
    let h = 0;
    if (list)
      for (const b of list) {
        const o = this.all[b]!;
        if (o !== self && o.h > h && pointInPts(o.pts, e, n)) h = o.h;
      }
    return h;
  }

  area(b: Building): number {
    const i = this.index.get(b);
    return i === undefined ? 0 : this.geo[i * 3 + 2]!;
  }

  /** Calls `visit` for every other building whose centroid lies within `r` metres. */
  forNear(
    e: number,
    n: number,
    r: number,
    self: Building,
    visit: (b: Building, area: number, d: number) => void,
  ) {
    for (let i = Math.floor((e - r) / CTX_CELL); i <= Math.floor((e + r) / CTX_CELL); i++)
      for (let j = Math.floor((n - r) / CTX_CELL); j <= Math.floor((n + r) / CTX_CELL); j++) {
        const list = this.cells.get(ctxKey(i, j));
        if (!list) continue;
        for (const b of list) {
          const be = this.geo[b * 3]!;
          const bn = this.geo[b * 3 + 1]!;
          if (Math.floor(be / CTX_CELL) !== i || Math.floor(bn / CTX_CELL) !== j) continue;
          const d = Math.hypot(be - e, bn - n);
          if (d <= r && this.all[b] !== self) visit(this.all[b]!, this.geo[b * 3 + 2]!, d);
        }
      }
  }
}

export function createBuildingContext(all: readonly Building[]): BuildingContext {
  return new BuildingContext(all);
}

// ---------------------------------------------------------------- vertex sink

/** Growing vertex buffers; coordinates are local to the current building (u, y, w), u × y = w. */
class Sink {
  private pos = new Float32Array(3 * 8192);
  private nor = new Int8Array(4 * 8192);
  private col = new Uint8Array(4 * 8192);
  private uv = new Float32Array(2 * 8192);
  private lay = new Float32Array(8192);
  private idx = new Uint32Array(3 * 8192);
  nv = 0;
  ni = 0;
  // building frame → world
  private ox = 0;
  private oz = 0;
  private dx = 1;
  private dz = 0;
  // current surface
  private r = 255;
  private g = 255;
  private b = 255;
  private layer = 0;
  private s0 = 255;
  private s1 = 255;

  frame(ox: number, oz: number, dx: number, dz: number): void {
    this.ox = ox;
    this.oz = oz;
    this.dx = dx;
    this.dz = dz;
  }

  /** Layer and paint of the next faces. */
  use(layer: number, c: Rgb, k = 1, accent = 0): void {
    this.layer = layer + accent / 16;
    this.r = Math.min(255, Math.round(c[0] * 255 * k));
    this.g = Math.min(255, Math.round(c[1] * 255 * k));
    this.b = Math.min(255, Math.round(c[2] * 255 * k));
    this.s0 = this.s1 = 255;
  }

  /** Baked shade at the lower / upper edge of the next quads. */
  shade(bottom: number, top: number): void {
    this.s0 = Math.round(bottom * 255);
    this.s1 = Math.round(top * 255);
  }

  private room(v: number, i: number): void {
    if (this.nv + v > this.lay.length) {
      const n = this.lay.length * 2;
      const grow = <T extends Float32Array | Int8Array | Uint8Array>(a: T, b: T): T => {
        b.set(a);
        return b;
      };
      this.pos = grow(this.pos, new Float32Array(n * 3));
      this.nor = grow(this.nor, new Int8Array(n * 4));
      this.col = grow(this.col, new Uint8Array(n * 4));
      this.uv = grow(this.uv, new Float32Array(n * 2));
      this.lay = grow(this.lay, new Float32Array(n));
    }
    if (this.ni + i > this.idx.length) {
      const b = new Uint32Array(this.idx.length * 2);
      b.set(this.idx);
      this.idx = b;
    }
  }

  private vert(
    u: number,
    y: number,
    w: number,
    nu: number,
    ny: number,
    nw: number,
    s: number,
    t: number,
    k: number,
  ) {
    const i = this.nv++;
    const { dx, dz } = this;
    this.pos[i * 3] = this.ox + u * dx - w * dz;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = this.oz + u * dz + w * dx;
    this.nor[i * 4] = Math.round((nu * dx - nw * dz) * 127);
    this.nor[i * 4 + 1] = Math.round(ny * 127);
    this.nor[i * 4 + 2] = Math.round((nu * dz + nw * dx) * 127);
    this.col[i * 4] = this.r;
    this.col[i * 4 + 1] = this.g;
    this.col[i * 4 + 2] = this.b;
    this.col[i * 4 + 3] = k;
    this.uv[i * 2] = s;
    this.uv[i * 2 + 1] = t;
    this.lay[i] = this.layer;
  }

  /** Vertical rectangle seen from outside: a = left, b = right. */
  wall(
    au: number,
    aw: number,
    bu: number,
    bw: number,
    y0: number,
    y1: number,
    s0: number,
    s1: number,
    t0: number,
    t1: number,
  ): void {
    this.room(4, 6);
    const l = Math.hypot(bu - au, bw - aw) || 1;
    const nu = -(bw - aw) / l;
    const nw = (bu - au) / l;
    const v = this.nv;
    this.vert(au, y0, aw, nu, 0, nw, s0, t0, this.s0);
    this.vert(bu, y0, bw, nu, 0, nw, s1, t0, this.s0);
    this.vert(bu, y1, bw, nu, 0, nw, s1, t1, this.s1);
    this.vert(au, y1, aw, nu, 0, nw, s0, t1, this.s1);
    this.fan(v, 4);
  }

  /** Quad with an explicit texture range: a, b = lower edge left to right, then c, d back along the upper edge. */
  quad(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    us: number,
    t0: number,
    t1: number,
  ): void {
    this.room(4, 6);
    const xu = b[0] - a[0];
    const xy = b[1] - a[1];
    const xw = b[2] - a[2];
    const zu = d[0] - a[0];
    const zy = d[1] - a[1];
    const zw = d[2] - a[2];
    const nu = xy * zw - xw * zy;
    const ny = xw * zu - xu * zw;
    const nw = xu * zy - xy * zu;
    const l = Math.hypot(nu, ny, nw) || 1;
    const v = this.nv;
    this.vert(a[0], a[1], a[2], nu / l, ny / l, nw / l, 0, t0, this.s0);
    this.vert(b[0], b[1], b[2], nu / l, ny / l, nw / l, us, t0, this.s0);
    this.vert(c[0], c[1], c[2], nu / l, ny / l, nw / l, us, t1, this.s1);
    this.vert(d[0], d[1], d[2], nu / l, ny / l, nw / l, 0, t1, this.s1);
    this.fan(v, 4);
  }

  private fan(v: number, n: number): void {
    for (let i = 2; i < n; i++) {
      this.idx[this.ni++] = v;
      this.idx[this.ni++] = v + i - 1;
      this.idx[this.ni++] = v + i;
    }
  }

  /**
   * Convex planar polygon from the scratch points Q[0..n) facing towards (fu, fy, fw); texture runs in metres
   * along the horizontal and the slope direction, `sc` modules per metre.
   */
  facet(n: number, fu: number, fy: number, fw: number, sc = 1 / MODULE_M): void {
    this.room(n, (n - 2) * 3);
    // Newell normal
    let nu = 0;
    let ny = 0;
    let nw = 0;
    for (let i = 0; i < n; i++) {
      const a = i * 3;
      const b = ((i + 1) % n) * 3;
      nu += (Q[a + 1]! - Q[b + 1]!) * (Q[a + 2]! + Q[b + 2]!);
      ny += (Q[a + 2]! - Q[b + 2]!) * (Q[a]! + Q[b]!);
      nw += (Q[a]! - Q[b]!) * (Q[a + 1]! + Q[b + 1]!);
    }
    const l = Math.hypot(nu, ny, nw);
    if (l < 1e-6) return;
    const flip = nu * fu + ny * fy + nw * fw < 0;
    const k = (flip ? -1 : 1) / l;
    nu *= k;
    ny *= k;
    nw *= k;
    // eave direction, slope direction (upwards)
    let eu = nw;
    let ew = -nu;
    const el = Math.hypot(eu, ew);
    if (el < 0.02) {
      eu = 1;
      ew = 0;
    } else {
      eu /= el;
      ew /= el;
    }
    let pu = -ny * ew;
    let py = nw * -eu + nu * ew;
    let pw = ny * eu;
    if (py < 0) {
      pu = -pu;
      py = -py;
      pw = -pw;
    }
    const v = this.nv;
    for (let q = 0; q < n; q++) {
      const i = (flip ? n - 1 - q : q) * 3;
      const u = Q[i]!;
      const y = Q[i + 1]!;
      const w = Q[i + 2]!;
      this.vert(
        u,
        y,
        w,
        nu,
        ny,
        nw,
        (u * eu + w * ew) * sc,
        (u * pu + (y - facetY) * py + w * pw) * sc,
        this.s1,
      );
    }
    this.fan(v, n);
  }

  get triangles(): number {
    return this.ni / 3;
  }

  finish(): THREE.BufferGeometry | null {
    if (!this.ni) return null;
    const g = new THREE.BufferGeometry();
    const n = this.nv;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, n * 4), 4, true));
    g.setAttribute('color', new THREE.BufferAttribute(this.col.slice(0, n * 4), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, n * 2), 2));
    g.setAttribute('layer', new THREE.BufferAttribute(this.lay.slice(0, n), 1));
    const idx = n < 65536 ? new Uint16Array(this.idx.subarray(0, this.ni)) : this.idx.slice(0, this.ni);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** Footprints narrower (on average) and longer than this (m) are free-standing walls, not houses. */
const WALL_MAX_WIDTH = 1.3;
const WALL_MIN_LENGTH = 8;
const WALL_HEIGHT = 1.6;

/** Scratch polygon for `facet`: u, y, w per point; heights are textured relative to facetY. */
const Q = new Float64Array(3 * 32);
let facetY = 0;
function q(i: number, u: number, y: number, w: number): void {
  Q[i * 3] = u;
  Q[i * 3 + 1] = y;
  Q[i * 3 + 2] = w;
}

/** Buffers are reused between jobs; interleaved jobs get their own. */
const sinks: Sink[] = [];

// ---------------------------------------------------------------- one building

type RoofShape = 'gable' | 'hip' | 'half' | 'shed' | 'flat';

/** Look of the current building, filled by `chooseLook`. */
interface Look {
  style: BuildingStyle;
  wall: Rgb;
  /** Paint of the ground floor and plinth where they differ (chalets, farms). */
  base: Rgb;
  accent: number;
  ground: number;
  upper: number;
  /** Plain wall next to the windows, below them and in gables. */
  plainGround: number;
  plainUpper: number;
  gable: number;
  gablePaint: Rgb;
  plinth: number;
  roof: number;
  roofPaint: Rgb;
  roofShape: RoofShape;
  /** tan of the roof pitch. */
  pitch: number;
  eaves: number;
  verge: number;
  thick: number;
  trim: Rgb;
  soffit: Rgb;
  /** Bay width aimed for (m). */
  bay: number;
  floor: number;
  door: number;
}

const look: Look = {
  style: 'house',
  wall: WHITE,
  base: WHITE,
  accent: 0,
  ground: L.winShutter,
  upper: L.winShutter,
  plainGround: L.plaster,
  plainUpper: L.plaster,
  gable: L.plaster,
  gablePaint: WHITE,
  plinth: L.plaster,
  roof: L.clay,
  roofPaint: WHITE,
  roofShape: 'gable',
  pitch: 0.6,
  eaves: 0.6,
  verge: 0.4,
  thick: 0.2,
  trim: WHITE,
  soffit: SOFFIT_WOOD,
  bay: 3,
  floor: 2.8,
  door: L.door,
};

const MAX_PTS = 200;
/** Cleaned footprint in the building frame (clockwise seen from above, so outside is left of the walls' faces). */
const pu = new Float64Array(MAX_PTS);
const pw = new Float64Array(MAX_PTS);
/** Ground height at each corner; height of the neighbour built against each wall. */
const pg = new Float64Array(MAX_PTS);
const party = new Float64Array(MAX_PTS);
const tmpU = new Float64Array(MAX_PTS);
const tmpW = new Float64Array(MAX_PTS);
const inU = new Float64Array(MAX_PTS);
const inW = new Float64Array(MAX_PTS);
/** Roof rectangles of the wings: u0, w0, u1, w1 each; the first is the main one. */
const wings = new Float64Array(4 * 5);

const pick = <T>(a: readonly T[], r: number): T => a[Math.min(a.length - 1, Math.floor(r * a.length))]!;
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

class Builder {
  private n = 0;
  private R: () => number = Math.random;
  private lod: 0 | 1 = 0;
  // wall frame: origin, direction to the right (seen from outside)
  private au = 0;
  private aw = 0;
  private ru = 1;
  private rw = 0;
  // roof quad (corners c0 → c1 and c3 → c2 are the long sides)
  private readonly c = new Float64Array(8);
  private pitched = false;
  /** Front wall (door, shops), −1 if none. */
  private front = -1;
  private y0 = 0;
  private wallTop = 0;
  private floors = 1;
  private windowsFixed = 0;

  constructor(
    private readonly out: Sink,
    private readonly f: BuildingFrame,
    private readonly ctx: BuildingContext,
    private readonly seed: number,
    private readonly forced: BuildingStyle | undefined,
  ) {}

  /** Adds one building; returns true if it got a pitched roof. */
  add(b: Building, lod: 0 | 1): boolean {
    const f = this.f;
    this.lod = lod;
    this.pitched = false;
    const p = b.pts;
    const total = p.length / 2;
    if (total < 3 || total > MAX_PTS) return false;
    // ring without duplicate and straight corners, relative to the first point
    const e0 = p[0]!;
    const n0 = p[1]!;
    let n = 0;
    for (let i = 0; i < total; i++) {
      const a = (i + total - 1) % total;
      const c = (i + 1) % total;
      const ax = p[i * 2]! - p[a * 2]!;
      const an = p[i * 2 + 1]! - p[a * 2 + 1]!;
      const bx = p[c * 2]! - p[i * 2]!;
      const bn = p[c * 2 + 1]! - p[i * 2 + 1]!;
      const la = Math.hypot(ax, an);
      const lb = Math.hypot(bx, bn);
      if (la < 0.15 || (total > 4 && Math.abs(ax * bn - an * bx) < 0.05 * la * lb && ax * bx + an * bn > 0))
        continue;
      tmpU[n] = f.wx(p[i * 2]!) - f.wx(e0);
      tmpW[n] = f.wz(p[i * 2 + 1]!) - f.wz(n0);
      n++;
    }
    if (n < 3) return false;
    let area2 = 0;
    let cx = 0;
    let cz = 0;
    let sin4 = 0;
    let cos4 = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      area2 += tmpU[i]! * tmpW[j]! - tmpU[j]! * tmpW[i]!;
      cx += tmpU[i]!;
      cz += tmpW[i]!;
      const du = tmpU[j]! - tmpU[i]!;
      const dw = tmpW[j]! - tmpW[i]!;
      const l = Math.hypot(du, dw);
      const a = Math.atan2(dw, du) * 4;
      sin4 += Math.sin(a) * l;
      cos4 += Math.cos(a) * l;
    }
    const area = Math.abs(area2 / 2);
    if (area < 4) return false;
    cx /= n;
    cz /= n;
    let rot = Math.atan2(sin4, cos4) / 4;
    // frame with u along the longer side of the bounding rectangle
    let uMin = 0;
    let uMax = 0;
    let wMin = 0;
    let wMax = 0;
    let dx = 1;
    let dz = 0;
    for (let turn = 0; turn < 2; turn++) {
      dx = Math.cos(rot);
      dz = Math.sin(rot);
      uMin = wMin = Infinity;
      uMax = wMax = -Infinity;
      for (let i = 0; i < n; i++) {
        const x = tmpU[i]! - cx;
        const z = tmpW[i]! - cz;
        const u = x * dx + z * dz;
        const w = -x * dz + z * dx;
        const k = area2 > 0 ? n - 1 - i : i;
        pu[k] = u;
        pw[k] = w;
        if (u < uMin) uMin = u;
        if (u > uMax) uMax = u;
        if (w < wMin) wMin = w;
        if (w > wMax) wMax = w;
      }
      if (uMax - uMin >= wMax - wMin - 0.01) break;
      rot += Math.PI / 2;
    }
    this.n = n;
    const ox = f.wx(e0) + cx;
    const oz = f.wz(n0) + cz;
    // world → LV95 is a shift and a flip
    const eOf = (u: number, w: number) => e0 + (ox + u * dx - w * dz - f.wx(e0));
    const nOf = (u: number, w: number) => n0 - (oz + u * dz + w * dx - f.wz(n0));
    this.out.frame(ox, oz, dx, dz);

    let gMin = Infinity;
    let gMax = -Infinity;
    let gSum = 0;
    for (let i = 0; i < n; i++) {
      const g = f.ground(eOf(pu[i]!, pw[i]!), nOf(pu[i]!, pw[i]!));
      pg[i] = g;
      if (g < gMin) gMin = g;
      if (g > gMax) gMax = g;
      gSum += g;
    }
    const gMean = gSum / n;
    const E = eOf(0, 0);
    const N = nOf(0, 0);
    const R = (this.R = rng(
      this.seed ^ Math.imul(Math.round(E * 10) | 0, 73856093) ^ Math.imul(Math.round(N * 10) | 0, 19349663),
    ));

    // party walls
    let shared = 0;
    let around = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const du = pu[j]! - pu[i]!;
      const dw = pw[j]! - pw[i]!;
      const l = Math.hypot(du, dw) || 1;
      const mu = (pu[i]! + pu[j]!) / 2 - (dw / l) * 0.4;
      const mw = (pw[i]! + pw[j]!) / 2 + (du / l) * 0.4;
      party[i] = this.ctx.heightAt(eOf(mu, mw), nOf(mu, mw), b);
      if (party[i]! > b.h * 0.6) shared += l;
      around += l;
    }
    // Churchyard, vineyard and garden walls are mapped like houses, with an invented height.
    const thin = (2 * area) / around < WALL_MAX_WIDTH && around > WALL_MIN_LENGTH * 2;
    if (thin && !this.forced && b.kind === BUILDING_KIND.generic && b.minH < 0.5 && shared < around * 0.4) {
      this.freeWall();
      return false;
    }

    let h = b.h;
    const lenU = uMax - uMin;
    const lenW = wMax - wMin;
    const style = this.forced ?? this.chooseStyle(b, area, lenU, lenW, n, E, N, gMean, shared);
    if (!style) return false;
    if (style === 'garage') h = Math.min(h, 2.75 + R() * 0.4);
    else if (style === 'shed') h = Math.min(h, 2.6 + 0.4 * Math.sqrt(area));
    // Small annexes carry the map's minimum height, which would make towers of them.
    else if (area < 70 && style !== 'churchTower' && style !== 'stack' && style !== 'castle')
      h = Math.min(h, 3 + 0.75 * Math.sqrt(area));
    this.setPlace(E, N);
    this.dress(style, b, area, E, N, gMean, h);

    const raised = b.minH > 0.5;
    this.y0 = raised ? gMean + b.minH : gMean + 0.12;
    const top = gMean + h;
    if (!(top > this.y0 + 1.2)) return false;
    facetY = top;

    this.front = -1;
    if (!raised) this.findFront(E, N, eOf, nOf);

    if (style === 'churchTower') this.churchTower(b, area, E, N, gMin, gMean);
    else if (style === 'castle' || style === 'stack') this.tower(style, gMin, top, uMin, uMax, wMin, wMax);
    else this.body(b, area, top, uMin, uMax, wMin, wMax);
    return this.pitched;
  }

  /** Low stone wall on the footprint; its top follows the ground. */
  private freeWall(): void {
    const { out, n } = this;
    out.use(L.stone, STONE);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      q(0, pu[i]!, pg[i]! - 1.5, pw[i]!);
      q(1, pu[j]!, pg[j]! - 1.5, pw[j]!);
      q(2, pu[j]!, pg[j]! + WALL_HEIGHT, pw[j]!);
      q(3, pu[i]!, pg[i]! + WALL_HEIGHT, pw[i]!);
      facetY = pg[i]!;
      out.facet(4, -(pw[j]! - pw[i]!), 0, pu[j]! - pu[i]!);
    }
    const contour: THREE.Vector2[] = [];
    for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(pu[i], pw[i]));
    out.use(L.stone, STONE, 1.1);
    for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) {
      for (let i = 0; i < 3; i++) q(i, pu[t[i]!]!, pg[t[i]!]! + WALL_HEIGHT, pw[t[i]!]!);
      out.facet(3, 0, 1, 0);
    }
  }

  // ---------------------------------------------------------------- style

  private chooseStyle(
    b: Building,
    area: number,
    len: number,
    wid: number,
    n: number,
    e: number,
    nn: number,
    alt: number,
    shared: number,
  ): BuildingStyle | null {
    const R = this.R;
    const h = b.h;
    // hidden inside a taller part
    if (this.ctx.heightAt(e, nn, b) >= h && b.minH < 0.5 && area < 200) return null;
    if (b.kind === BUILDING_KIND.worship) {
      if (area < 150 && h > 17 && h > 1.7 * Math.sqrt(area)) {
        // towers come as a stack of parts: the widest one draws them all
        let inner = false;
        this.ctx.forNear(e, nn, 4, b, (o, a) => {
          if (
            o.kind === BUILDING_KIND.worship &&
            o.h > 17 &&
            a < 150 &&
            (a > area || (a === area && o.h > h))
          )
            inner = true;
        });
        return inner ? null : 'churchTower';
      }
      return area < 14 ? 'shed' : 'church';
    }
    if (b.kind === BUILDING_KIND.greenhouse) return 'greenhouse';
    if (b.kind === BUILDING_KIND.tower) return h > 45 ? 'stack' : 'castle';
    if (h > 20 && area < 60) return 'stack';
    this.ctx.surroundings(e, nn);
    const { coverage, count } = this.ctx;
    if (b.kind === BUILDING_KIND.highRise || h > 27) return area > 2500 ? 'office' : 'highRise';
    const rural = count < 16 && coverage < 0.16;
    // slowly varying taste of the neighbourhood, mixed with the owner's
    const region = valueNoise(e / 170, nn / 170, this.seed + 5);
    const taste = region * 0.65 + R() * 0.35;
    if (area < 45 || (area < 70 && h < 6.6)) {
      if (h > 9 && area > 24) return coverage > 0.3 ? 'oldTown' : 'house';
      if (wid < 2.3) return 'shed';
      return rural || alt > 700 ? (R() < 0.8 ? 'shed' : 'garage') : R() < 0.62 ? 'garage' : 'shed';
    }
    const old = coverage > 0.34 && shared > 3 && h < 22 && area < 520;
    if (old) return taste > 0.63 && R() < 0.45 ? 'riegel' : 'oldTown';
    if (area > 1000) return h > 13.5 ? (taste > 0.42 ? 'office' : 'apartments') : 'industrial';
    if (area > 520) {
      if (rural) return h > 7 ? 'farm' : 'barn';
      if (h > 12) return coverage > 0.3 && taste > 0.5 ? 'office' : 'apartments';
      return R() < 0.7 ? 'industrial' : 'apartments';
    }
    if (rural) {
      if (area > 190 && h > 7) return taste > 0.75 && alt > 750 ? 'chalet' : 'farm';
      if (h < 7.5 || R() < 0.3) return 'barn';
    }
    if (alt > 640 && h < 14 && area < 360 && taste + (alt - 640) / 1500 > 0.62) return 'chalet';
    if (h > 11.5 && area > 210 && len > 13) return taste > 0.28 || h > 14 ? 'apartments' : 'house';
    if (h < 10.5 && area > 85 && (n > 5 ? taste > 0.5 : taste > 0.66)) return 'villa';
    if (taste < 0.3 && R() < 0.4 && h > 7) return 'riegel';
    return 'house';
  }

  private dress(
    style: BuildingStyle,
    b: Building,
    area: number,
    e: number,
    nn: number,
    alt: number,
    h: number,
  ) {
    const R = this.R;
    const k = look;
    const region = valueNoise(e / 130 + 40, nn / 130, this.seed + 9);
    k.style = style;
    k.base = k.wall = pick(PLASTER, R());
    k.accent = pick(
      [ACCENT.green, ACCENT.green, ACCENT.red, ACCENT.blue, ACCENT.brown, ACCENT.grey, ACCENT.sage],
      region * 0.5 + R() * 0.5,
    );
    k.ground = k.upper = L.winShutter;
    k.plainGround = k.plainUpper = k.gable = k.plinth = L.plaster;
    k.roof = L.clay;
    k.roofPaint = pick(ROOF_CLAY, R());
    k.roofShape = 'gable';
    k.pitch = 0.62;
    k.eaves = 0.65;
    k.verge = 0.45;
    k.thick = 0.2;
    k.trim = R() < 0.5 ? WHITE : SOFFIT_WOOD;
    k.soffit = SOFFIT_WOOD;
    k.bay = 3;
    k.floor = 2.8;
    k.door = L.door;
    this.windowsFixed = 0;
    switch (style) {
      case 'chalet':
        k.wall = pick(TIMBER, region * 0.5 + R() * 0.5);
        k.base = R() < 0.6 ? WHITE : STONE;
        k.ground = k.base === WHITE ? L.winShutter : L.stone;
        k.plainGround = k.plinth = k.base === WHITE ? L.plaster : L.stone;
        k.upper = L.winTimber;
        k.plainUpper = k.gable = L.timber;
        k.accent = pick([ACCENT.green, ACCENT.red, ACCENT.green, ACCENT.white, ACCENT.brown], R());
        k.roof = L.shingle;
        k.roofPaint = R() < 0.45 ? pick(ROOF_CLAY, R()) : pick(ROOF_SHINGLE, R());
        k.pitch = 0.4 + R() * 0.06;
        k.eaves = 1.15;
        k.verge = 1.35;
        k.thick = 0.24;
        k.trim = k.wall;
        k.bay = 2.7;
        k.floor = 2.65;
        break;
      case 'house': {
        const r = R();
        k.roofShape = r < 0.62 ? 'gable' : r < 0.84 ? 'half' : 'hip';
        k.pitch = 0.6 + R() * 0.25;
        if (R() < 0.2 + region * 0.25) {
          k.roof = L.shingle;
          k.roofPaint = pick(ROOF_DARK, R());
        }
        if (R() < 0.2) k.ground = k.upper = L.winStone;
        if (R() < 0.16) {
          // timber-clad upper floor
          k.upper = L.winTimber;
          k.plainUpper = k.gable = L.timber;
          k.base = k.wall;
          k.wall = pick(TIMBER, R());
        } else if (R() < 0.3) {
          k.gable = L.boards;
        }
        break;
      }
      case 'oldTown': {
        k.wall = k.base = pick(PLASTER_OLD, R());
        k.upper = R() < 0.72 ? L.winShutter : L.winStone;
        k.ground = R() < 0.3 ? L.stone : k.upper;
        k.plainGround = k.plinth = k.ground === L.stone ? L.stone : L.plaster;
        if (k.ground === L.stone) k.base = STONE;
        k.pitch = 0.95 + R() * 0.25;
        k.roofShape = R() < 0.72 ? 'gable' : 'half';
        k.eaves = 0.5;
        k.verge = 0.22;
        k.bay = 2.55;
        k.floor = 2.75;
        k.accent = pick(
          [ACCENT.green, ACCENT.red, ACCENT.blue, ACCENT.brown, ACCENT.sage, ACCENT.petrol, ACCENT.oxblood],
          R(),
        );
        break;
      }
      case 'riegel':
        k.wall = pick(PLASTER, R() * 0.4);
        k.base = R() < 0.5 ? STONE : k.wall;
        k.ground = k.base === STONE ? L.stone : L.winShutter;
        k.plainGround = k.plinth = k.base === STONE ? L.stone : L.plaster;
        k.upper = L.winRiegel;
        k.plainUpper = k.gable = L.riegel;
        k.accent = R() < 0.6 ? ACCENT.oxblood : ACCENT.brown;
        k.pitch = 0.95 + R() * 0.15;
        k.roofShape = R() < 0.6 ? 'gable' : 'half';
        k.eaves = 0.8;
        k.verge = 0.5;
        k.soffit = k.trim = lin(0x5a3a28);
        break;
      case 'farm':
        k.wall = pick(PLASTER, R() * 0.6);
        k.base = k.wall;
        k.roofShape = R() < 0.35 ? 'gable' : R() < 0.7 ? 'half' : 'hip';
        k.pitch = alt > 800 ? 0.6 : 0.8;
        k.eaves = 1.3;
        k.verge = 0.7;
        k.thick = 0.26;
        k.trim = pick(TIMBER_GREY, R());
        if (R() < 0.3) {
          k.upper = L.winRiegel;
          k.plainUpper = L.riegel;
          k.accent = ACCENT.oxblood;
        } else k.gable = L.boards;
        break;
      case 'barn':
      case 'shed':
        k.wall = k.base = pick(TIMBER_GREY, R());
        k.ground = k.upper = k.plainGround = k.plainUpper = k.gable = L.boards;
        k.plinth = L.stone;
        k.pitch = 0.5 + R() * 0.2;
        k.eaves = style === 'barn' ? 0.9 : 0.4;
        k.verge = style === 'barn' ? 0.6 : 0.3;
        k.trim = k.soffit = k.wall;
        k.thick = style === 'barn' ? 0.2 : 0.12;
        k.door = style === 'barn' ? L.barnDoor : L.boards;
        k.roofShape = style === 'shed' && R() < 0.45 ? 'shed' : 'gable';
        if (style === 'shed' && R() < 0.4) {
          k.roof = L.metal;
          k.roofPaint = pick(ROOF_METAL, R());
        }
        break;
      case 'garage':
        k.wall = k.base = pick(PLASTER_MODERN, R());
        k.ground = k.upper = L.plaster;
        k.door = L.garage;
        k.accent = pick([ACCENT.grey, ACCENT.white, ACCENT.anthracite, ACCENT.oak], R());
        k.roof = L.gravel;
        k.roofShape = R() < 0.72 ? 'flat' : 'gable';
        k.eaves = 0.3;
        k.verge = 0.2;
        if (k.roofShape === 'gable') k.roof = L.clay;
        break;
      case 'apartments':
        k.wall = k.base = pick(R() < 0.55 ? PLASTER_MODERN : PLASTER, R());
        k.ground = k.upper = L.winModern;
        k.accent = pick([ACCENT.anthracite, ACCENT.grey, ACCENT.petrol, ACCENT.oak], R());
        k.roofShape = R() < 0.66 || area > 700 ? 'flat' : R() < 0.6 ? 'gable' : 'hip';
        k.pitch = 0.42;
        k.eaves = 0.8;
        if (h < 13 && R() < 0.35) k.upper = k.ground = L.winShutter;
        break;
      case 'villa':
        k.wall = k.base = pick(PLASTER_MODERN, R());
        k.ground = L.glazing;
        k.upper = R() < 0.5 ? L.winModern : L.glazing;
        k.accent = pick([ACCENT.anthracite, ACCENT.oak, ACCENT.grey], R());
        k.roofShape = 'flat';
        if (R() < 0.4) {
          k.wall = pick(TIMBER, 0.3 + R() * 0.7);
          k.plainUpper = L.boards;
          k.upper = L.glazing;
        }
        k.floor = 3;
        break;
      case 'office':
        k.wall = k.base = pick(PLASTER_MODERN, R());
        k.ground = L.curtain;
        k.upper = R() < 0.6 ? L.curtain : L.winModern;
        k.roofShape = 'flat';
        k.floor = 3.3;
        this.windowsFixed = FIXED;
        break;
      case 'industrial':
        k.wall = k.base = pick(CORRUGATED, region * 0.4 + R() * 0.6);
        k.ground = k.upper = k.plainGround = k.plainUpper = k.gable = L.corrugated;
        k.plinth = L.plaster;
        k.door = L.garage;
        k.accent = pick([ACCENT.grey, ACCENT.blue, ACCENT.anthracite, ACCENT.white], R());
        k.roofShape = R() < 0.6 || area > 2200 ? 'flat' : 'gable';
        k.pitch = 0.22;
        k.eaves = 0.3;
        k.verge = 0.2;
        k.roof = L.metal;
        k.roofPaint = pick(ROOF_METAL, R());
        k.floor = 4.2;
        k.trim = k.soffit = k.roofPaint;
        break;
      case 'church':
        k.wall = k.base = R() < 0.8 ? WHITE : STONE;
        k.ground = k.upper = L.winChurch;
        k.pitch = 1.05;
        k.eaves = 0.45;
        k.verge = 0.3;
        k.trim = STONE;
        k.bay = 3.8;
        k.floor = 30;
        k.accent = ACCENT.brown;
        this.windowsFixed = FIXED;
        break;
      case 'highRise':
        k.wall = k.base = pick(PLASTER_MODERN, R());
        k.ground = L.curtain;
        k.upper = R() < 0.5 ? L.curtain : L.winModern;
        k.roofShape = 'flat';
        k.floor = 3.05;
        break;
      case 'greenhouse':
        k.wall = k.base = lin(0xe6efe9);
        k.ground = k.upper = k.plainGround = k.plainUpper = k.gable = k.roof = L.curtain;
        k.roofPaint = k.wall;
        k.pitch = 0.5;
        k.eaves = 0.1;
        k.verge = 0.05;
        k.thick = 0.06;
        k.trim = k.soffit = WHITE;
        k.bay = 3;
        k.floor = 3;
        this.windowsFixed = FIXED;
        break;
      case 'castle':
        k.wall = k.base = R() < 0.5 ? STONE : WHITE;
        k.ground =
          k.upper =
          k.plainGround =
          k.plainUpper =
          k.gable =
          k.plinth =
            k.wall === STONE ? L.stone : L.plaster;
        k.pitch = 1.3;
        k.eaves = 0.55;
        k.trim = k.soffit = lin(0x5a3a28);
        break;
      case 'churchTower':
        k.wall = k.base = WHITE;
        k.ground = k.upper = L.plaster;
        k.roofPaint = pick(SPIRE, R());
        k.roof = L.shingle;
        break;
      case 'stack':
        k.wall = k.base = CONCRETE;
        k.ground = k.upper = L.plaster;
        k.roofShape = 'flat';
        break;
    }
    if (b.minH > 0.5) k.roofShape = 'flat';
    if (k.roofShape === 'flat') k.roof = style === 'industrial' ? L.metal : L.gravel;
  }

  // ---------------------------------------------------------------- walls

  /** The wall that faces the ridden road (or any long free wall) gets the door. */
  private findFront(
    e: number,
    nn: number,
    eOf: (u: number, w: number) => number,
    nOf: (u: number, w: number) => number,
  ) {
    const road = this.f.roadDist;
    const near = !!road && road(e, nn) < 70;
    const n = this.n;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const du = pu[j]! - pu[i]!;
      const dw = pw[j]! - pw[i]!;
      const l = Math.hypot(du, dw);
      if (l < 2.5 || party[i]! > 0) continue;
      let c: number;
      if (near) {
        const mu = (pu[i]! + pu[j]!) / 2 - (dw / l) * 3;
        const mw = (pw[i]! + pw[j]!) / 2 + (du / l) * 3;
        c = road!(eOf(mu, mw), nOf(mu, mw)) - Math.min(l, 9) * 0.15;
      } else c = -l * (0.5 + this.R());
      if (c < best) {
        best = c;
        this.front = i;
      }
    }
  }

  private setWall(i: number): number {
    const j = (i + 1) % this.n;
    this.au = pu[i]!;
    this.aw = pw[i]!;
    const du = pu[j]! - this.au;
    const dw = pw[j]! - this.aw;
    const l = Math.hypot(du, dw) || 1;
    this.ru = du / l;
    this.rw = dw / l;
    return l;
  }

  /** Point of the wall frame: s to the right, d outwards. */
  private fu(s: number, d: number): number {
    return this.au + this.ru * s - this.rw * d;
  }
  private fw(s: number, d: number): number {
    return this.aw + this.rw * s + this.ru * d;
  }

  /** Part of the current wall. */
  private panel(
    s0: number,
    s1: number,
    y0: number,
    y1: number,
    u0: number,
    u1: number,
    v0: number,
    v1: number,
  ) {
    this.out.wall(this.fu(s0, 0), this.fw(s0, 0), this.fu(s1, 0), this.fw(s1, 0), y0, y1, u0, u1, v0, v1);
  }

  /** All walls from the ground to `top`; `windows` false: plain. */
  private walls(top: number, eavesShade: number, plinthColor: Rgb): void {
    const { out, y0, n, lod } = this;
    const k = look;
    const floors = (this.floors = Math.max(1, Math.round((top - y0) / k.floor)));
    const fh = (top - y0) / floors;
    const flat = k.style === 'industrial' || k.style === 'greenhouse';
    const barnFrom = k.style === 'farm' ? this.barnSplit : Infinity;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const len = this.setWall(i);
      if (len < 0.05) continue;
      const lowest = Math.min(pg[i]!, pg[j]!) - 0.4;
      const neighbour = party[i]! > 0 ? y0 + party[i]! : -Infinity;
      if (neighbour > top + 1 && lod === 1) continue;
      const blind = neighbour > top - 1.2 || len < 2.1 || top - y0 < 2;
      const isBarn = (this.fu(len / 2, 0) - this.barnU) * this.barnDir > barnFrom;
      const wall = isBarn ? this.barnPaint : k.wall;
      const base = isBarn ? this.barnPaint : k.base;
      const plainG = isBarn ? L.boards : k.plainGround;
      const plainU = isBarn ? L.boards : k.plainUpper;
      const off = Math.floor(this.R() * 60);

      // plinth or basement down to the lowest ground
      const drop = y0 - (pg[i]! + pg[j]!) / 2;
      let bottom = y0;
      const bays = Math.max(1, Math.round(len / k.bay));
      let margin = 0;
      if (bays === 1 && len > 3.4) margin = (len - 3) / 2;
      const mixed = k.style === 'villa' && this.R() < 0.4;
      const winG = isBarn ? L.boards : mixed ? L.winModern : k.ground;
      if (!blind && drop > 2.3 && !flat && winG !== L.stone && lod === 0) {
        bottom = y0 - fh;
        out.use(L.garage === k.door ? plainG : winG === L.shop ? L.winShutter : winG, base, 1, k.accent);
        this.row(len, bays, margin, bottom, y0, off, -1, 0, plainG, base);
      }
      if (lowest < bottom - 0.02) {
        out.use(k.plinth, k.plinth === L.stone ? STONE_GREY : plinthColor);
        out.shade(0.7, 0.9);
        this.panel(0, len, lowest, bottom, 0, len / MODULE_M, (lowest - bottom) / MODULE_M, 0);
      }

      if (flat) {
        this.hallWall(i, len, top);
        continue;
      }
      if (blind) {
        const us = len / MODULE_M;
        const split = plainG !== plainU || base !== wall;
        const mid = split && floors > 1 ? y0 + fh : top;
        out.use(plainG, base, 1, k.accent);
        out.shade(0.85, mid === top ? eavesShade : 1);
        this.panel(0, len, y0, mid, 0, us, 0, (mid - y0) / MODULE_M);
        if (mid < top) {
          out.use(plainU, wall, 1, k.accent);
          out.shade(1, eavesShade);
          this.panel(0, len, mid, top, 0, us, 0, (top - mid) / MODULE_M);
        }
        continue;
      }

      // ground floor: window bays with the door, shops, garage
      const gTop = y0 + fh;
      const atFront = i === this.front || (k.style === 'farm' && i === this.front + 1);
      const hasDoor = atFront && lod === 0 && drop < 1.6 && drop > -0.8;
      const shops = k.style === 'oldTown' && i === this.front && this.shop && drop < 0.9;
      const single = floors === 1;
      if (k.style === 'church') {
        this.churchWall(len, bays, top, hasDoor, eavesShade, base);
        continue;
      }
      const g = shops ? L.shop : winG;
      if (!hasDoor && g === k.upper && base === wall && !isBarn) {
        // nothing special below: one quad for all floors
        this.rowMaterial(k.upper, wall);
        out.shade(0.9, eavesShade);
        this.row(len, bays, margin, y0, top, off, 0, floors, plainU, wall);
        continue;
      }
      out.shade(0.82, single ? eavesShade : 1);
      let doorBay = -1;
      if (hasDoor) {
        const at = bays === 1 ? 0 : shops ? (this.R() < 0.5 ? 0 : bays - 1) : Math.floor(this.R() * bays);
        const bw = (len - 2 * margin) / bays;
        const rowAt = (a: number, z: number, layer: number) => {
          if (z <= a) return;
          this.rowMaterial(layer, base);
          out.shade(0.82, single ? eavesShade : 1);
          this.panel(margin + a * bw, margin + z * bw, y0, gTop, off + a, off + z, 0, 1);
        };
        doorBay = at;
        const door = isBarn || k.style === 'barn' ? L.barnDoor : k.door;
        // doors on stone or timber ground floors: masonry around the frame is plaster
        rowAt(0, at, g);
        rowAt(at, at + 1, door);
        const garage =
          bays > 2 && k.style !== 'oldTown' && !isBarn && area2garage(k.style) && this.R() < 0.35;
        if (garage) {
          const ga = at === 0 ? bays - 1 : 0;
          if (ga > at) {
            rowAt(at + 1, ga, g);
            rowAt(ga, ga + 1, L.garage);
          } else rowAt(at + 1, bays, g);
        } else rowAt(at + 1, bays, g);
        if (margin > 0) this.margins(len, margin, y0, gTop, plainG, base);
        this.doorAt(margin + (at + 0.5) * bw, bw, y0, gTop, drop, door, shops);
      } else {
        this.rowMaterial(g, base);
        out.shade(0.82, single ? eavesShade : 1);
        this.row(len, bays, margin, y0, gTop, off, 0, 1, plainG, base);
      }
      if (g === L.stone && lod === 0) {
        // small windows set into the masonry
        const bw = (len - 2 * margin) / bays;
        out.use(L.winStone + FIXED, STONE);
        for (let b = 0; b < bays; b++)
          if (b !== doorBay && this.R() < 0.75) this.boxWindow(margin + (b + 0.5) * bw, y0 + 0.85, 0.5, 1.25);
      }
      if (shops && lod === 0) this.awnings(len, bays, margin, gTop);
      if (single) continue;
      this.rowMaterial(isBarn ? L.boards : mixed ? L.winModern : k.upper, wall);
      out.shade(1, eavesShade);
      this.row(len, bays, margin, gTop, top, off, 1, floors, plainU, wall);
    }
  }

  private rowMaterial(layer: number, paint: Rgb): void {
    this.out.use(layer + this.windowsFixed, paint, 1, look.accent);
  }

  private row(
    len: number,
    bays: number,
    margin: number,
    y0: number,
    y1: number,
    off: number,
    v0: number,
    v1: number,
    plain: number,
    paint: Rgb,
  ): void {
    this.panel(margin, len - margin, y0, y1, off, off + bays, v0, v1);
    if (margin > 0) this.margins(len, margin, y0, y1, plain, paint);
  }

  private margins(len: number, m: number, y0: number, y1: number, plain: number, paint: Rgb): void {
    this.out.use(plain, paint, 1, look.accent);
    this.out.shade(0.92, 0.92);
    const s = m / MODULE_M;
    const t = (y1 - y0) / MODULE_M;
    this.panel(0, m, y0, y1, 0, s, 0, t);
    this.panel(len - m, len, y0, y1, 0, s, 0, t);
  }

  // filled per building by body()
  private shop = false;
  private barnSplit = Infinity;
  private barnU = 0;
  private barnDir = 1;
  private barnPaint: Rgb = WHITE;

  private doorAt(
    s: number,
    bw: number,
    y0: number,
    y1: number,
    drop: number,
    layer: number,
    shop: boolean,
  ): void {
    const k = look;
    if (layer === L.garage || layer === L.barnDoor) return;
    // steps down to the ground
    const steps = drop > 0.25 ? Math.min(4, Math.ceil(drop / 0.2)) : 0;
    this.out.use(L.plaster, CONCRETE, 0.8);
    for (let i = 0; i < steps; i++)
      this.box(
        s - 0.8,
        s + 0.8,
        0,
        0.35 + 0.3 * (steps - i),
        y0 - (i + 1) * 0.19 - 0.6,
        y0 - i * 0.19,
        1 | 2 | 4 | 8,
      );
    if (shop || k.style === 'riegel') return;
    // canopy over the door
    if (this.R() < 0.6 && y1 - y0 > 2.4) {
      const w = Math.min(1.1, bw * 0.45);
      this.out.use(k.style === 'house' || k.style === 'chalet' ? L.timber : L.plaster, k.trim, 0.9);
      const y = y0 + (y1 - y0) * 0.9;
      this.box(s - w, s + w, 0, 1.05, y, y + 0.12, 1 | 2 | 4 | 8 | 16);
    }
  }

  private awnings(len: number, bays: number, margin: number, y1: number): void {
    if (this.R() < 0.35) return;
    const c = pick(AWNINGS, this.R());
    const s0 = margin + 0.3;
    const s1 = len - margin - 0.3;
    const y = y1 - 0.55;
    const d = 1.15;
    const { out } = this;
    out.use(L.plaster, c);
    q(0, this.fu(s0, 0.02), y, this.fw(s0, 0.02));
    q(1, this.fu(s1, 0.02), y, this.fw(s1, 0.02));
    q(2, this.fu(s1, d), y - 0.45, this.fw(s1, d));
    q(3, this.fu(s0, d), y - 0.45, this.fw(s0, d));
    out.facet(4, 0, 1, 0);
    out.use(L.plaster, c, 0.55);
    out.facet(4, 0, -1, 0);
    out.use(L.plaster, c, 0.9);
    out.wall(
      this.fu(s0, d),
      this.fw(s0, d),
      this.fu(s1, d),
      this.fw(s1, d),
      y - 0.67,
      y - 0.45,
      0,
      bays,
      0,
      0.07,
    );
  }

  private churchWall(len: number, bays: number, top: number, door: boolean, eaves: number, paint: Rgb): void {
    const { out, y0 } = this;
    if (door && len < 14) {
      // west front: portal, plain wall, rose instead of tall windows
      const dw = Math.min(3, len);
      const a = (len - dw) / 2;
      const dh = Math.min(3.4, (top - y0) * 0.6);
      out.use(L.door + FIXED, paint, 1, look.accent);
      this.panel(a, a + dw, y0, y0 + dh, 0, 1, 0, 1);
      out.use(L.plaster, paint);
      if (a > 0.05) {
        this.panel(0, a, y0, y0 + dh, 0, a / 3, 0, dh / 3);
        this.panel(a + dw, len, y0, y0 + dh, 0, a / 3, 0, dh / 3);
      }
      out.shade(1, eaves);
      this.panel(0, len, y0 + dh, top, 0, len / 3, 0, (top - y0 - dh) / 3);
      return;
    }
    out.use(L.winChurch + FIXED, paint);
    out.shade(0.85, eaves);
    this.panel(0, len, y0, top, 0, bays, 0, 1);
  }

  /** Industrial halls and greenhouses: continuous cladding, roller doors, a strip of windows. */
  private hallWall(i: number, len: number, top: number): void {
    const { out, y0, lod } = this;
    const k = look;
    const us = len / MODULE_M;
    if (k.style === 'greenhouse') {
      out.use(L.curtain + FIXED, k.wall);
      this.panel(
        0,
        len,
        y0,
        top,
        0,
        Math.max(1, Math.round(us * 2)),
        0.25,
        Math.max(1.02, ((top - y0) / 3) * 2),
      );
      return;
    }
    const strip = top - y0 > 4.2 && len > 6;
    const s0 = strip ? top - 1.9 : top;
    const doors = lod === 0 && i === this.front && len > 7 ? Math.min(3, Math.floor(len / 7)) : 0;
    let x = 0;
    const dh = Math.min(3.6, s0 - y0 - 0.2);
    const y1 = y0 + dh;
    const plain = (a: number, b: number, ya: number, yb: number) => {
      if (b - a < 0.02 || yb - ya < 0.02) return;
      out.use(L.corrugated, k.wall);
      out.shade(ya === y0 ? 0.85 : 1, 1);
      this.panel(a, b, ya, yb, a / MODULE_M, b / MODULE_M, (ya - y0) / MODULE_M, (yb - y0) / MODULE_M);
    };
    for (let d = 0; d < doors; d++) {
      const c = ((d + 0.5) * len) / doors;
      plain(x, c - 1.9, y0, y1);
      out.use(L.garage, k.wall, 1, k.accent);
      this.panel(c - 1.9, c + 1.9, y0, y1, 0, 1, 0, 0.8);
      x = c + 1.9;
    }
    if (doors) {
      plain(x, len, y0, y1);
      plain(0, len, y1, s0);
    } else plain(0, len, y0, s0);
    if (strip) {
      out.use(L.curtain, k.wall);
      this.panel(0, len, s0, top - 0.7, 0, Math.round(us), 0.25, 0.95);
      plain(0, len, top - 0.7, top);
    }
  }

  /**
   * Box in the current wall frame. Faces: 1 front, 2 left, 4 right, 8 top, 16 bottom, 32 back. The vertical
   * texture range defaults to metres.
   */
  private box(
    s0: number,
    s1: number,
    d0: number,
    d1: number,
    y0: number,
    y1: number,
    faces: number,
    v0 = 0,
    v1 = (y1 - y0) / MODULE_M,
  ): void {
    const { out } = this;
    const a0 = this.fu(s0, d0);
    const a1 = this.fw(s0, d0);
    const b0 = this.fu(s0, d1);
    const b1 = this.fw(s0, d1);
    const c0 = this.fu(s1, d1);
    const c1 = this.fw(s1, d1);
    const e0 = this.fu(s1, d0);
    const e1 = this.fw(s1, d0);
    const us = (s1 - s0) / MODULE_M;
    const ds = (d1 - d0) / MODULE_M;
    if (faces & 1) out.wall(b0, b1, c0, c1, y0, y1, 0, us, v0, v1);
    if (faces & 2) out.wall(a0, a1, b0, b1, y0, y1, 0, ds, v0, v1);
    if (faces & 4) out.wall(c0, c1, e0, e1, y0, y1, 0, ds, v0, v1);
    if (faces & 32) out.wall(e0, e1, a0, a1, y0, y1, 0, us, v0, v1);
    if (faces & 24) {
      const y = faces & 8 ? y1 : y0;
      q(0, a0, y, a1);
      q(1, b0, y, b1);
      q(2, c0, y, c1);
      q(3, e0, y, e1);
      if (faces & 8) out.facet(4, 0, 1, 0);
      if (faces & 16) {
        for (let i = 0; i < 4; i++) Q[i * 3 + 1] = y0;
        out.facet(4, 0, -1, 0);
      }
    }
  }

  private balcony(s0: number, s1: number, depth: number, y: number, timber: boolean, inside: boolean): void {
    const { out } = this;
    const k = look;
    out.use(timber ? L.timber : L.plaster, timber ? k.wall : WHITE, timber ? 0.85 : 0.9);
    out.shade(0.8, 0.9);
    this.box(s0, s1, 0, depth, y - 0.18, y, 1 | 2 | 4 | 8 | 16);
    const strip = timber ? BALUSTRADE : RAILING;
    const hgt = timber ? 1.12 : 1.0;
    out.use(L.trim, timber ? k.wall : k.wall, 1, k.accent);
    this.box(s0, s1, 0, depth, y, y + hgt, 1 | 2 | 4, strip[0], strip[1]);
    if (inside) {
      // the inner side of the railing
      out.shade(0.8, 0.8);
      const e = 0.04;
      out.wall(
        this.fu(s1, depth - e),
        this.fw(s1, depth - e),
        this.fu(s0, depth - e),
        this.fw(s0, depth - e),
        y,
        y + hgt * 0.8,
        0,
        (s1 - s0) / 3,
        strip[0],
        strip[0] + (strip[1] - strip[0]) * 0.8,
      );
    }
  }

  // ---------------------------------------------------------------- roofs

  private corner(u0: number, w0: number, u1: number, w1: number): void {
    const c = this.c;
    c[0] = u0;
    c[1] = w0;
    c[2] = u1;
    c[3] = w0;
    c[4] = u1;
    c[5] = w1;
    c[6] = u0;
    c[7] = w1;
  }

  /** Scratch point i at s along / t across the roof quad (0..1, beyond = overhang), height y. */
  private rp(i: number, s: number, t: number, y: number): void {
    const c = this.c;
    const a = (1 - s) * (1 - t);
    const b = s * (1 - t);
    const d = s * t;
    const e = (1 - s) * t;
    q(i, a * c[0]! + b * c[2]! + d * c[4]! + e * c[6]!, y, a * c[1]! + b * c[3]! + d * c[5]! + e * c[7]!);
  }

  /** Vertical board below the edge between two roof points. */
  private fascia(s0: number, t0: number, ya: number, s1: number, t1: number, yb: number, h: number): void {
    this.rp(0, s0, t0, ya);
    this.rp(1, s1, t1, yb);
    this.rp(2, s1, t1, yb - h);
    this.rp(3, s0, t0, ya - h);
    // outwards = away from the middle of the roof
    this.rp(4, 0.5, 0.5, 0);
    this.out.facet(4, Q[0]! + Q[3]! - 2 * Q[12]!, 0, Q[2]! + Q[5]! - 2 * Q[14]!);
  }

  /**
   * Pitched roof over the current roof quad. `yE` is where the wall meets the underside, `rise` the height of the
   * ridge above that. Overhangs: eave sides t = 0 / 1, ends s = 0 / 1. `ends`: bit 1 / 2 = close the gable walls.
   */
  private roof(
    shape: RoofShape,
    yE: number,
    rise: number,
    o0: number,
    o1: number,
    e0: number,
    e1: number,
    ends: number,
  ): void {
    const { out, lod, c } = this;
    const k = look;
    this.pitched = true;
    const len = (Math.hypot(c[2]! - c[0]!, c[3]! - c[1]!) + Math.hypot(c[4]! - c[6]!, c[5]! - c[7]!)) / 2;
    const wid = (Math.hypot(c[6]! - c[0]!, c[7]! - c[1]!) + Math.hypot(c[4]! - c[2]!, c[5]! - c[3]!)) / 2;
    const th = lod ? 0.02 : k.thick;
    const y = yE + k.thick;
    const s0 = -e0 / len;
    const s1 = 1 + e1 / len;
    const t0 = -o0 / wid;
    const t1 = 1 + o1 / wid;
    const slope = shape === 'shed' ? rise / wid : rise / (wid / 2);
    const top = y + rise;
    const y0 = y - slope * o0;
    const y1 = y - slope * o1;
    const surface = () => out.use(k.roof, k.roofPaint);
    const under = () => {
      out.use(L.timber, k.soffit, 0.62);
    };

    if (shape === 'shed') {
      for (let pass = 0; pass < (lod ? 1 : 2); pass++) {
        const d = pass ? -th : 0;
        this.rp(0, s0, t0, y0 + d);
        this.rp(1, s1, t0, y0 + d);
        this.rp(2, s1, t1, y + rise + slope * o1 + d);
        this.rp(3, s0, t1, y + rise + slope * o1 + d);
        if (pass) under();
        else surface();
        out.facet(4, 0, pass ? -1 : 1, 0);
      }
      if (!lod) {
        const yh = y + rise + slope * o1;
        out.use(L.timber, k.trim);
        this.fascia(s0, t0, y0, s1, t0, y0, th);
        this.fascia(s0, t1, yh, s1, t1, yh, th);
        this.fascia(s0, t0, y0, s0, t1, yh, th);
        this.fascia(s1, t0, y0, s1, t1, yh, th);
      }
      // triangular sides and the high wall
      out.use(k.gable, k.gablePaint, 1, k.accent);
      for (const s of [0, 1]) {
        this.rp(0, s, 0, yE);
        this.rp(1, s, 1, yE);
        this.rp(2, s, 1, yE + rise);
        this.out.facet(3, ...this.away(s, 0.5));
      }
      this.rp(0, 0, 1, yE);
      this.rp(1, 1, 1, yE);
      this.rp(2, 1, 1, yE + rise);
      this.rp(3, 0, 1, yE + rise);
      this.out.facet(4, ...this.away(0.5, 1));
      return;
    }

    // where the ridge ends and how high the gable walls reach
    const hipRun = clamp((wid / 2) * 0.95, 0.5, len / 2) / len;
    const cut = shape === 'half' ? 0.52 : 1;
    const yCut = y + rise * cut;
    const tCut = 0.5 * cut;
    const halfRun = clamp(((1 - cut) * rise) / (slope * 1.25), 0.3, len * 0.4) / len;
    const r0 = shape === 'hip' ? hipRun : shape === 'half' ? s0 + halfRun : s0;
    const r1 = shape === 'hip' ? 1 - hipRun : shape === 'half' ? s1 - halfRun : s1;

    for (let pass = 0; pass < (lod ? 1 : 2); pass++) {
      const d = pass ? -th : 0;
      const up = pass ? -1 : 1;
      if (pass) under();
      else surface();
      for (let side = 0; side < 2; side++) {
        const te = side ? t1 : t0;
        const ye = (side ? y1 : y0) + d;
        this.rp(0, s0, te, ye);
        this.rp(1, s1, te, ye);
        if (shape === 'half') {
          const tc = side ? 1 - tCut : tCut;
          this.rp(2, s1, tc, yCut + d);
          this.rp(3, r1, 0.5, top + d);
          this.rp(4, r0, 0.5, top + d);
          this.rp(5, s0, tc, yCut + d);
          out.facet(6, 0, up, 0);
        } else {
          this.rp(2, r1, 0.5, top + d);
          this.rp(3, r0, 0.5, top + d);
          out.facet(4, 0, up, 0);
        }
      }
      if (shape !== 'gable')
        for (let end = 0; end < 2; end++) {
          const se = end ? s1 : s0;
          if (shape === 'hip') {
            this.rp(0, se, t0, y0 + d);
            this.rp(1, se, t1, y1 + d);
          } else {
            this.rp(0, se, tCut, yCut + d);
            this.rp(1, se, 1 - tCut, yCut + d);
          }
          this.rp(2, end ? r1 : r0, 0.5, top + d);
          out.facet(3, 0, up, 0);
        }
    }

    if (!lod) {
      out.use(L.timber, k.trim);
      this.fascia(s0, t0, y0, s1, t0, y0, th);
      this.fascia(s0, t1, y1, s1, t1, y1, th);
      for (let end = 0; end < 2; end++) {
        const se = end ? s1 : s0;
        if (shape === 'hip') this.fascia(se, t0, y0, se, t1, y0, th);
        else {
          this.fascia(se, t0, y0, se, tCut, yCut, th + 0.04);
          this.fascia(se, t1, y1, se, 1 - tCut, yCut, th + 0.04);
          if (shape === 'half') this.fascia(se, tCut, yCut, se, 1 - tCut, yCut, th);
        }
      }
    }

    if (shape === 'hip') return;
    for (let end = 0; end < 2; end++) {
      if (!(ends & (1 << end))) continue;
      const farm = look.style === 'farm' && this.barnDir * (end ? 1 : -1) > 0;
      if (farm) out.use(L.boards, this.barnPaint);
      else out.use(k.gable, k.gablePaint, 1, k.accent);
      this.rp(0, end, 0, yE);
      this.rp(1, end, 1, yE);
      if (shape === 'half') {
        this.rp(2, end, 1 - tCut, yE + rise * cut);
        this.rp(3, end, tCut, yE + rise * cut);
      } else this.rp(2, end, 0.5, yE + rise);
      const [au, ay, aw] = this.away(end, 0.5);
      facetY = yE;
      out.facet(shape === 'half' ? 4 : 3, au, ay, aw);
      if (rise > 2.5 && !farm && k.style !== 'barn' && k.style !== 'shed')
        this.atticWindow(end, yE, rise * cut, wid, rise, au, aw);
    }
  }

  /** Direction from the middle of the roof quad to a point on its border. */
  private away(s: number, t: number): [number, number, number] {
    this.rp(10, s, t, 0);
    this.rp(11, 0.5, 0.5, 0);
    return [Q[30]! - Q[33]!, 0, Q[32]! - Q[35]!];
  }

  /** Window(s) in a gable wall: the middle of a window module, set just before the wall. */
  private atticWindow(
    end: number,
    yE: number,
    high: number,
    wid: number,
    rise: number,
    au: number,
    aw: number,
  ) {
    const k = look;
    const layer =
      k.gable === L.timber
        ? L.winTimber
        : k.gable === L.riegel
          ? L.winRiegel
          : k.gable === L.boards
            ? L.winTimber
            : k.upper === L.winModern || k.style === 'church'
              ? L.winStone
              : k.upper;
    if (k.style === 'church' && high < 3) return;
    const y0 = yE + 0.35;
    const hh = Math.min(1.75, high - 0.7);
    if (hh < 1.1) return;
    // half width of the gable at the window's head
    const room = (wid / 2) * (1 - (0.35 + hh) / rise) - 0.25;
    const ww = 2.4;
    const count = room > 2.7 && k.style !== 'church' ? 2 : room > 0.75 ? 1 : 0;
    const w = Math.min(ww, room * 2) / wid;
    const l = Math.hypot(au, aw) || 1;
    this.out.use(layer + FIXED, k.gablePaint, 1, k.accent);
    for (let i = 0; i < count; i++) {
      const c = count === 1 ? 0.5 : 0.5 + (i ? 1 : -1) * (1.45 / wid);
      // left → right seen from outside
      const dir = end ? 1 : -1;
      this.rp(0, end, c + (dir * w) / 2, 0);
      this.rp(1, end, c - (dir * w) / 2, 0);
      const du = (au / l) * 0.03;
      const dw = (aw / l) * 0.03;
      const su = 0.5 - (w * wid) / 6;
      this.out.wall(
        Q[0]! + du,
        Q[2]! + dw,
        Q[3]! + du,
        Q[5]! + dw,
        y0,
        y0 + hh,
        su,
        1 - su,
        0.24,
        0.24 + hh / 3,
      );
    }
  }

  /** Frame along an eave of the roof quad: side 0 / 1, outwards = away from the ridge. */
  private eaveFrame(side: number): number {
    const c = this.c;
    const [a, b] = side ? [6, 4] : [2, 0];
    this.au = c[a]!;
    this.aw = c[a + 1]!;
    const du = c[b]! - this.au;
    const dw = c[b + 1]! - this.aw;
    const l = Math.hypot(du, dw) || 1;
    this.ru = du / l;
    this.rw = dw / l;
    return l;
  }

  /** Chimneys, dormers and solar panels on a gable-like roof (current roof quad). */
  private roofExtras(yE: number, rise: number, len: number, wid: number, shape: RoofShape): void {
    const { out, R } = this;
    const k = look;
    const slope = rise / (wid / 2);
    const y = yE + k.thick;
    const st = k.style;
    const inset = shape === 'hip' ? wid / 2 : shape === 'half' ? wid * 0.25 : 0.6;
    if (
      st === 'barn' ||
      st === 'shed' ||
      st === 'garage' ||
      st === 'industrial' ||
      st === 'church' ||
      st === 'greenhouse'
    )
      return;
    // chimneys near the ridge
    const chimneys = len > 15 ? 2 : 1;
    for (let i = 0; i < chimneys; i++) {
      this.eaveFrame(R() < 0.5 ? 0 : 1);
      const s = len * (chimneys === 2 ? (i ? 0.72 : 0.28) : 0.3 + R() * 0.4);
      const d = -(wid / 2 - 0.7 - R() * 0.5);
      const w = 0.32 + R() * 0.14;
      const base = y + slope * -d - 0.6;
      const top = y + rise + 0.55 + R() * 0.35;
      const brick = R() < 0.4;
      out.use(L.plaster, brick ? k.roofPaint : k.base, brick ? 0.95 : 0.85);
      out.shade(0.8, 0.95);
      this.box(s - w, s + w, d - w, d + w, base, top, 1 | 2 | 4 | 32);
      out.use(L.plaster, brick ? CONCRETE : k.roofPaint, 0.8);
      this.box(s - w - 0.07, s + w + 0.07, d - w - 0.07, d + w + 0.07, top, top + 0.1, 1 | 2 | 4 | 8 | 32);
    }
    // dormers
    const room = len - 2 * inset;
    const want =
      rise < 2.7 || room < 5
        ? 0
        : st === 'oldTown'
          ? R() < 0.7
            ? Math.min(3, Math.floor(room / 3.4))
            : 0
          : st === 'house' || st === 'apartments' || st === 'riegel'
            ? R() < 0.5
              ? Math.min(2, Math.floor(room / 4.5))
              : 0
            : 0;
    let solarSide = -1;
    if ((st === 'house' || st === 'farm' || st === 'villa' || st === 'apartments') && R() < 0.24)
      solarSide = R() < 0.5 ? 0 : 1;
    for (let side = 0; side < 2; side++) {
      if (side === solarSide || !want) continue;
      const l = this.eaveFrame(side);
      for (let i = 0; i < want; i++)
        this.dormer(inset + ((i + 0.5) * (l - 2 * inset)) / want, y, slope, rise, st === 'oldTown');
    }
    if (solarSide >= 0) {
      const l = this.eaveFrame(solarSide);
      const cols = Math.min(8, Math.floor((l - 2 * inset - 1) / 1));
      const rows = Math.min(3, Math.floor(((wid / 2 - 1.6) * Math.hypot(1, slope)) / 1.65));
      if (cols >= 3 && rows >= 1) {
        const run = 1.65 / Math.hypot(1, slope);
        const s0 = (l - cols) / 2;
        const d0 = 0.9;
        out.use(L.trim, WHITE);
        for (let r = 0; r < rows; r++) {
          const da = d0 + r * run;
          const db = da + run - 0.03;
          const ya = y + slope * da + 0.12;
          const yb = y + slope * db + 0.12;
          this.slopeQuad(s0, s0 + cols, -da, -db, ya, yb, cols / 3, SOLAR);
        }
      }
    }
  }

  /** Quad lying on a roof slope with explicit texture range (eave edge da, upper edge db). */
  private slopeQuad(
    s0: number,
    s1: number,
    da: number,
    db: number,
    ya: number,
    yb: number,
    us: number,
    v: readonly [number, number],
  ) {
    const at = (s: number, d: number, y: number) => [this.fu(s, d), y, this.fw(s, d)] as const;
    this.out.quad(at(s0, da, ya), at(s1, da, ya), at(s1, db, yb), at(s0, db, yb), us, v[0], v[1]);
  }

  private dormer(s: number, y: number, slope: number, rise: number, small: boolean): void {
    const { out } = this;
    const k = look;
    const w = small ? 0.62 : 0.85;
    const d0 = 0.7 + rise * 0.08;
    const hw = small ? 1.05 : 1.2;
    const hr = small ? 0.55 : 0.6;
    const d1 = d0 + hw / slope;
    const d2 = d0 + (hw + hr) / slope;
    if (d2 * slope > rise - 0.15) return;
    const yb = y + slope * d0 - 0.05;
    const yt = yb + hw;
    const yr = yt + hr;
    const front: number =
      k.upper === L.winTimber ? L.winTimber : k.upper === L.winRiegel ? L.winRiegel : L.winStone;
    out.use(front + FIXED, k.base, 1, k.accent);
    // front with the window's middle, gable triangle above
    const su = 0.5 - 0.235;
    out.wall(
      this.fu(s - w, -d0),
      this.fw(s - w, -d0),
      this.fu(s + w, -d0),
      this.fw(s + w, -d0),
      yb,
      yt,
      su,
      1 - su,
      0.3,
      0.86,
    );
    out.use(L.plaster, k.base, 0.95);
    q(0, this.fu(s - w, -d0), yt, this.fw(s - w, -d0));
    q(1, this.fu(s + w, -d0), yt, this.fw(s + w, -d0));
    q(2, this.fu(s, -d0), yr, this.fw(s, -d0));
    const nu = -this.rw;
    const nw = this.ru;
    out.facet(3, nu, 0, nw);
    for (const g of [-1, 1]) {
      out.use(L.plaster, k.base, 0.82);
      q(0, this.fu(s + g * w, -d0), yb, this.fw(s + g * w, -d0));
      q(1, this.fu(s + g * w, -d0), yt, this.fw(s + g * w, -d0));
      q(2, this.fu(s + g * w, -d1), yt, this.fw(s + g * w, -d1));
      out.facet(3, this.ru * g, 0, this.rw * g);
      out.use(k.roof, k.roofPaint);
      const o = 0.18;
      const f = d0 - 0.25;
      const ye = yt - (o * hr) / w + 0.06;
      q(0, this.fu(s + g * (w + o), -f), ye, this.fw(s + g * (w + o), -f));
      q(1, this.fu(s, -f), yr + 0.06, this.fw(s, -f));
      q(2, this.fu(s, -d2 - 0.1), yr + 0.06, this.fw(s, -d2 - 0.1));
      q(3, this.fu(s + g * (w + o), -d1 - 0.1), ye, this.fw(s + g * (w + o), -d1 - 0.1));
      out.facet(4, 0, 1, 0);
    }
  }

  // ---------------------------------------------------------------- flat roofs

  /** Footprint moved inwards by d (negative: outwards) into inU / inW; false if it degenerates. */
  private inset(d: number): boolean {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n;
      const c = (i + 1) % n;
      let ax = pu[i]! - pu[a]!;
      let aw = pw[i]! - pw[a]!;
      let bx = pu[c]! - pu[i]!;
      let bw = pw[c]! - pw[i]!;
      const la = Math.hypot(ax, aw) || 1;
      const lb = Math.hypot(bx, bw) || 1;
      ax /= la;
      aw /= la;
      bx /= lb;
      bw /= lb;
      // inward normals
      const mu = aw + bw;
      const mw = -ax - bx;
      const m2 = mu * mu + mw * mw;
      const f = m2 > 0.3 ? (2 * d) / m2 : 0;
      inU[i] = pu[i]! + mu * f;
      inW[i] = pw[i]! + mw * f;
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const du = pu[j]! - pu[i]!;
      const dw = pw[j]! - pw[i]!;
      if ((inU[j]! - inU[i]!) * du + (inW[j]! - inW[i]!) * dw < 0.02 * (du * du + dw * dw)) return false;
    }
    return true;
  }

  /** Adds corners where the walls cross the line u = at (dwelling | barn). */
  private cutRing(at: number): void {
    for (let i = 0; i < this.n; i++) {
      const j = (i + 1) % this.n;
      const a = pu[i]! - at;
      const b = pu[j]! - at;
      if (a * b >= 0 || Math.min(Math.abs(a), Math.abs(b)) < 1 || this.n >= MAX_PTS - 1) continue;
      const t = a / (a - b);
      for (let m = this.n; m > i + 1; m--) for (const x of [pu, pw, pg, party]) x[m] = x[m - 1]!;
      const w = pw[i]! + (pw[j === 0 ? 0 : i + 2]! - pw[i]!) * t;
      const g = pg[i]! + (pg[j === 0 ? 0 : i + 2]! - pg[i]!) * t;
      pu[i + 1] = at;
      pw[i + 1] = w;
      pg[i + 1] = g;
      party[i + 1] = party[i]!;
      this.n++;
      if (this.front > i) this.front++;
      i++;
    }
  }

  /** Irregular footprints: roof slopes rise from every wall to a flat top. */
  private skirtRoof(top: number, total: number): boolean {
    const { out, n, lod } = this;
    const k = look;
    // as deep as the footprint allows
    let d = 3.6;
    while (d > 0.7 && !this.inset(d)) d *= 0.72;
    if (d <= 0.7) return false;
    const rise = Math.min(k.pitch * d, total - 2.6);
    if (rise < 0.4) return false;
    const paint = k.roof === L.gravel ? CONCRETE : k.roofPaint;
    k.roof = k.roof === L.gravel ? L.clay : k.roof;
    const yE = top - rise;
    this.wallTop = yE;
    this.walls(yE, 0.76, k.base);
    this.pitched = true;
    this.inset(d);
    tmpU.set(inU.subarray(0, n));
    tmpW.set(inW.subarray(0, n));
    const slope = rise / d;
    let shared = false;
    for (let i = 0; i < n; i++) if (party[i]! > 0) shared = true;
    const o = shared ? 0.12 : k.eaves;
    if (!this.inset(-o)) {
      inU.set(pu.subarray(0, n));
      inW.set(pw.subarray(0, n));
    }
    const ye = yE - slope * o + 0.12;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      out.use(k.roof, paint);
      q(0, inU[i]!, ye, inW[i]!);
      q(1, inU[j]!, ye, inW[j]!);
      q(2, tmpU[j]!, top, tmpW[j]!);
      q(3, tmpU[i]!, top, tmpW[i]!);
      out.facet(4, 0, 1, 0);
      if (lod) continue;
      out.use(L.timber, k.trim);
      out.wall(inU[i]!, inW[i]!, inU[j]!, inW[j]!, ye - 0.16, ye, 0, 1, 0, 0.05);
      out.use(L.timber, k.soffit, 0.6);
      q(0, inU[i]!, ye - 0.16, inW[i]!);
      q(1, inU[j]!, ye - 0.16, inW[j]!);
      q(2, pu[j]!, yE, pw[j]!);
      q(3, pu[i]!, yE, pw[i]!);
      out.facet(4, 0, -1, 0);
    }
    out.use(k.roof, paint);
    this.lid(tmpU, tmpW, top);
    if (!lod) this.facade(yE, 'flat');
    return true;
  }

  /** Horizontal lid over a ring. */
  private lid(u: Float64Array, w: Float64Array, y: number): void {
    const n = this.n;
    if (n === 4 && convex4(u, w)) {
      for (let i = 0; i < 4; i++) q(i, u[i]!, y, w[i]!);
      this.out.facet(4, 0, 1, 0);
      return;
    }
    const contour: THREE.Vector2[] = [];
    for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(u[i], w[i]));
    for (const t of THREE.ShapeUtils.triangulateShape(contour, [])) {
      for (let i = 0; i < 3; i++) q(i, u[t[i]!]!, y, w[t[i]!]!);
      this.out.facet(3, 0, 1, 0);
    }
  }

  private flatRoof(top: number, overhang: number): void {
    const { out, n, lod } = this;
    const k = look;
    const rim: Rgb = k.style === 'industrial' || k.style === 'villa' ? CONCRETE : k.wall;
    if (lod || n > 40) {
      out.use(k.roof, k.roofPaint === WHITE ? CONCRETE : k.roofPaint);
      this.lid(pu, pw, top);
      return;
    }
    if (overhang > 0 && this.inset(-overhang)) {
      // thin slab reaching over the walls
      const th = 0.32;
      out.use(L.plaster, rim, 1.05);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        out.wall(inU[i]!, inW[i]!, inU[j]!, inW[j]!, top - th, top, 0, 1, 0, 0.1);
        q(0, pu[i]!, top - th, pw[i]!);
        q(1, pu[j]!, top - th, pw[j]!);
        q(2, inU[j]!, top - th, inW[j]!);
        q(3, inU[i]!, top - th, inW[i]!);
        out.shade(0.7, 0.7);
        out.facet(4, 0, -1, 0);
        out.shade(1, 1);
      }
      out.use(k.roof, k.roofPaint);
      this.lid(inU, inW, top);
      return;
    }
    if (this.inset(0.28)) {
      // parapet
      const y = top - 0.35;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        out.use(L.metal, CONCRETE, 0.8);
        q(0, pu[i]!, top, pw[i]!);
        q(1, pu[j]!, top, pw[j]!);
        q(2, inU[j]!, top, inW[j]!);
        q(3, inU[i]!, top, inW[i]!);
        out.facet(4, 0, 1, 0);
        out.use(L.plaster, rim, 0.8);
        out.wall(inU[j]!, inW[j]!, inU[i]!, inW[i]!, y, top, 0, 1, 0, 0.1);
      }
      out.use(k.roof, k.roofPaint);
      this.lid(inU, inW, y);
    } else {
      out.use(k.roof, k.roofPaint);
      this.lid(pu, pw, top);
    }
  }

  // ---------------------------------------------------------------- whole bodies

  private body(
    b: Building,
    area: number,
    top: number,
    uMin: number,
    uMax: number,
    wMin: number,
    wMax: number,
  ): void {
    const { R, n, lod, out } = this;
    const k = look;
    k.gablePaint =
      k.gable === L.boards && k.style !== 'barn' && k.style !== 'shed' ? pick(TIMBER, R()) : k.wall;
    this.shop = k.style === 'oldTown' && R() < 0.6;
    this.barnSplit = Infinity;
    if (k.style === 'farm') {
      this.barnPaint = pick(TIMBER_GREY, R());
      this.barnU = (uMin + uMax) / 2;
      this.barnDir = R() < 0.5 ? 1 : -1;
      this.barnSplit = (uMax - uMin) * 0.06;
    }

    const len = uMax - uMin;
    const wid = wMax - wMin;
    const fill = area / (len * wid);
    let shape = k.roofShape;
    let count = 0;
    if (shape !== 'flat') {
      if (n === 4 && convex4(pu, pw) && fill > 0.6) count = this.quadCorners();
      else if (fill > 0.85) {
        this.corner(uMin, wMin, uMax, wMax);
        count = 1;
      } else count = this.split(area);
      if (!count) shape = 'flat';
      else if (wid > 24 && k.style !== 'industrial') shape = 'flat';
      if (shape === 'flat' && count) k.roof = k.roof === L.metal ? L.metal : L.gravel;
    }
    const total = top - this.y0;
    if (k.style === 'farm') this.cutRing(this.barnU + this.barnDir * this.barnSplit);

    if (!count && k.roofShape !== 'flat' && wid <= 24 && this.skirtRoof(top, total)) return;
    if (shape === 'flat') {
      this.flatBody(area, top, total);
      return;
    }

    // main roof
    const c = this.c;
    if (count > 1) {
      const [u0, w0, u1, w1] = [wings[0]!, wings[1]!, wings[2]!, wings[3]!];
      if (this.mainAcross) setQuad(c, u1, w0, u1, w1, u0, w1, u0, w0);
      else this.corner(u0, w0, u1, w1);
    }
    let span = (Math.hypot(c[6]! - c[0]!, c[7]! - c[1]!) + Math.hypot(c[4]! - c[2]!, c[5]! - c[3]!)) / 2;
    let long = (Math.hypot(c[2]! - c[0]!, c[3]! - c[1]!) + Math.hypot(c[4]! - c[6]!, c[5]! - c[7]!)) / 2;
    if (count === 1 && this.turnRidge(long, span)) {
      // ridge across: rotate the corners by one
      const [a0, a1] = [c[0]!, c[1]!];
      for (let i = 0; i < 6; i++) c[i] = c[i + 2]!;
      c[6] = a0;
      c[7] = a1;
      [span, long] = [long, span];
    }
    const minWall = Math.min(k.style === 'barn' || k.style === 'shed' ? 2 : 2.5, total * 0.7);
    const run = shape === 'shed' ? span : span / 2;
    const rise = clamp(k.pitch * run, 0.4, Math.max(0.5, total - k.thick - minWall));
    const yE = top - rise - k.thick;
    this.wallTop = yE;
    this.walls(yE, k.eaves > 0.4 ? 0.74 : 0.9, k.base);

    // eaves and verges stop at party walls
    let o0: number = k.eaves;
    let o1: number = k.eaves;
    let e0: number = k.verge;
    let e1: number = k.verge;
    for (let i = 0; i < this.n; i++) {
      if (party[i]! < b.h * 0.45) continue;
      const j = (i + 1) % this.n;
      const mu = (pu[i]! + pu[j]!) / 2;
      const mw = (pw[i]! + pw[j]!) / 2;
      // which side of the roof quad is this wall on?
      const s = this.sideOf(mu, mw);
      if (s === 0) o0 = 0.02;
      else if (s === 1) o1 = 0.02;
      else if (s === 2) e0 = 0.02;
      else e1 = 0.02;
    }
    if (shape === 'hip') e0 = e1 = Math.min(o0, o1);
    this.roof(shape, yE, rise, o0, o1, e0, e1, 3);
    if (count === 1 && fill < 0.985 && n > 4) {
      // the roof also covers recesses of the footprint: close it from below
      out.use(L.timber, k.soffit, 0.6);
      this.rp(0, 0, 0, yE - 0.02);
      this.rp(1, 1, 0, yE - 0.02);
      this.rp(2, 1, 1, yE - 0.02);
      this.rp(3, 0, 1, yE - 0.02);
      if (!lod) out.facet(4, 0, -1, 0);
    }
    if (!lod && shape !== 'shed') {
      this.roofExtras(yE, rise, long, span, shape);
      this.facade(yE, shape);
    }
    if (k.style === 'church') this.churchRoof(b, yE, rise, span, area);

    if (count > 1) this.wingRoofs(count, yE, rise);
  }

  /** Terraced town houses keep the eaves on the street; narrow ones between party walls show their gable. */
  private turnRidge(long: number, span: number): boolean {
    const k = look;
    if (long > span * 1.6 || k.style === 'church' || k.style === 'farm') return false;
    if (k.style !== 'oldTown' && k.style !== 'house' && k.style !== 'chalet') return false;
    return this.R() < 0.4 && long < 13;
  }

  /** 0 / 1: eave sides, 2 / 3: ends of the current roof quad nearest to a point. */
  private sideOf(u: number, w: number): number {
    const c = this.c;
    let best = Infinity;
    let side = 0;
    const map = [0, 3, 1, 2];
    for (let i = 0; i < 4; i++) {
      const a = i * 2;
      const b = ((i + 1) % 4) * 2;
      const du = c[b]! - c[a]!;
      const dw = c[b + 1]! - c[a + 1]!;
      const d = Math.abs((u - c[a]!) * dw - (w - c[a + 1]!) * du) / (Math.hypot(du, dw) || 1);
      if (d < best) {
        best = d;
        side = map[i]!;
      }
    }
    return side;
  }

  /** Roof quad = the four corners of the footprint, long sides first. */
  private quadCorners(): number {
    const c = this.c;
    const l0 = Math.hypot(pu[1]! - pu[0]!, pw[1]! - pw[0]!) + Math.hypot(pu[3]! - pu[2]!, pw[3]! - pw[2]!);
    const l1 = Math.hypot(pu[2]! - pu[1]!, pw[2]! - pw[1]!) + Math.hypot(pu[0]! - pu[3]!, pw[0]! - pw[3]!);
    const o = l0 >= l1 ? 0 : 1;
    // the footprint runs clockwise, the roof quad counter-clockwise: walk backwards
    for (let i = 0; i < 4; i++) {
      const k = (o + 1 - i + 8) % 4;
      c[i * 2] = pu[k]!;
      c[i * 2 + 1] = pw[k]!;
    }
    return 1;
  }

  /** Split a right-angled footprint into up to 4 rectangles; 0 if it is not right-angled enough. */
  private split(area: number): number {
    const n = this.n;
    if (n > 16) return 0;
    let skew = 0;
    let perimeter = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const du = Math.abs(pu[j]! - pu[i]!);
      const dw = Math.abs(pw[j]! - pw[i]!);
      perimeter += du + dw;
      if (Math.min(du, dw) > 0.22 * Math.max(du, dw)) skew += du + dw;
    }
    if (skew > 0.12 * perimeter) return 0;
    const nu = levels(pu, n, gridU);
    const nw = levels(pw, n, gridW);
    if (nu > 9 || nw > 9) return 0;
    for (let i = 0; i < nu - 1; i++)
      for (let j = 0; j < nw - 1; j++)
        cell[i * 8 + j] = inRing((gridU[i]! + gridU[i + 1]!) / 2, (gridW[j]! + gridW[j + 1]!) / 2, n) ? 1 : 0;
    let count = 0;
    let covered = 0;
    while (count < 4) {
      let best = 0;
      let bi = 0;
      let bj = 0;
      let bk = 0;
      let bl = 0;
      for (let i = 0; i < nu - 1; i++)
        for (let j = 0; j < nw - 1; j++) {
          if (cell[i * 8 + j] !== 1) continue;
          let lmax = nw - 1;
          for (let ii = i; ii < nu - 1; ii++) {
            let l = j;
            while (l < lmax && cell[ii * 8 + l] === 1) l++;
            lmax = l;
            if (lmax === j) break;
            const a = (gridU[ii + 1]! - gridU[i]!) * (gridW[lmax]! - gridW[j]!);
            if (a > best) {
              best = a;
              bi = i;
              bj = j;
              bk = ii + 1;
              bl = lmax;
            }
          }
        }
      if (best < Math.max(5, area * 0.04)) break;
      for (let i = bi; i < bk; i++) for (let j = bj; j < bl; j++) cell[i * 8 + j] = 2;
      wings[count * 4] = gridU[bi]!;
      wings[count * 4 + 1] = gridW[bj]!;
      wings[count * 4 + 2] = gridU[bk]!;
      wings[count * 4 + 3] = gridW[bl]!;
      covered += best;
      count++;
    }
    if (!count || covered < area * 0.9) return 0;
    // the main ridge follows the longer side
    if (wings[2]! - wings[0]! < wings[3]! - wings[1]!) this.mainAcross = true;
    else this.mainAcross = false;
    return Math.max(2, count);
  }
  private mainAcross = false;

  /** Roofs of the side wings; they run into the main roof, the depth test cuts the valleys. */
  private wingRoofs(count: number, yE: number, rise: number): void {
    const { out } = this;
    const k = look;
    const [mu0, mw0, mu1, mw1] = [wings[0]!, wings[1]!, wings[2]!, wings[3]!];
    const midU = (mu0 + mu1) / 2;
    const midW = (mw0 + mw1) / 2;
    // whatever no wing covers gets a lid
    out.use(k.roof === L.gravel ? L.gravel : k.roof, k.roofPaint, 0.9);
    if (this.n > 6 || count < 3) this.lid(pu, pw, yE - 0.03);
    for (let i = 1; i < count; i++) {
      const u0 = wings[i * 4]!;
      const w0 = wings[i * 4 + 1]!;
      const u1 = wings[i * 4 + 2]!;
      const w1 = wings[i * 4 + 3]!;
      if (u1 - u0 < 1 || w1 - w0 < 1) continue;
      // attached to a long side (runs across) or to an end of the main body
      const gapW = Math.max(w0 - mw1, mw0 - w1);
      const gapU = Math.max(u0 - mu1, mu0 - u1);
      const across = gapW > gapU;
      const wide = across ? u1 - u0 : w1 - w0;
      const deep = across ? w1 - w0 : u1 - u0;
      const slope = Math.min(k.pitch, (rise - 0.15) / (wide / 2));
      const wr = Math.max(0.35, slope * (wide / 2));
      const c = this.c;
      if (deep < 3.4 && wide > deep * 2.2) {
        // lean-to: falls away from the main body
        if (across && w0 > midW) setQuad(c, u1, w1, u0, w1, u0, w0, u1, w0);
        else if (across) setQuad(c, u0, w0, u1, w0, u1, w1, u0, w1);
        else if (u0 > midU) setQuad(c, u1, w0, u1, w1, u0, w1, u0, w0);
        else setQuad(c, u0, w1, u0, w0, u1, w0, u1, w1);
        this.roof('shed', yE - 0.02, 0.12 * deep, 0.3, 0, 0.2, 0.2, 0);
        continue;
      }
      // ridge outwards; c0 → c1 starts inside the main body
      const inW = this.mainAcross ? (w0 > midW ? mw1 - 0.3 : mw0 + 0.3) : midW;
      const inU = !this.mainAcross ? (u0 > midU ? mu1 - 0.3 : mu0 + 0.3) : midU;
      if (across && w0 > midW) setQuad(c, u1, inW, u1, w1, u0, w1, u0, inW);
      else if (across) setQuad(c, u0, inW, u0, w0, u1, w0, u1, inW);
      else if (u0 > midU) setQuad(c, inU, w0, u1, w0, u1, w1, inU, w1);
      else setQuad(c, inU, w1, u0, w1, u0, w0, inU, w0);
      this.roof('gable', yE, wr, k.eaves * 0.9, k.eaves * 0.9, 0, k.verge, 2);
    }
  }

  private flatBody(area: number, top: number, total: number): void {
    const { R, n, lod } = this;
    const k = look;
    // recessed top floor of flat-roofed blocks
    const attic =
      (k.style === 'apartments' || k.style === 'office') && total > 9 && n <= 8 && area > 220 && R() < 0.6;
    const slab = k.style === 'villa' ? 0.55 : k.style === 'apartments' && R() < 0.5 ? 0.35 : 0;
    const wallTop = attic ? top - 2.9 : top;
    this.wallTop = wallTop;
    this.walls(wallTop - (slab && !lod ? 0.32 : 0), slab ? 0.8 : 0.95, k.base);
    this.flatRoof(wallTop, slab);
    if (!lod) this.facade(wallTop, 'flat');
    if (attic) this.penthouse(wallTop, top);
    else if (!lod && area > 260 && this.inset(2)) this.plant(top);
  }

  private penthouse(y0: number, y1: number): void {
    const { out, n } = this;
    const k = look;
    if (!this.inset(2.2)) return;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const l = Math.hypot(inU[j]! - inU[i]!, inW[j]! - inW[i]!);
      out.use(L.glazing + FIXED, k.wall);
      out.wall(inU[i]!, inW[i]!, inU[j]!, inW[j]!, y0 - 0.4, y1, 0, Math.max(1, Math.round(l / 3)), 0, 1);
    }
    out.use(L.gravel, CONCRETE);
    this.lid(inU, inW, y1);
  }

  /** Lift head and ventilation on large flat roofs. */
  private plant(top: number): void {
    this.au = 0;
    this.aw = 0;
    this.ru = 1;
    this.rw = 0;
    if (!inRing(0, 0, this.n)) return;
    const w = 1.6 + this.R();
    this.out.use(L.corrugated, CONCRETE, 0.95);
    this.box(-w, w, -1.4, 1.4, top - 0.4, top + 1.5, 1 | 2 | 4 | 8 | 32);
  }

  /** Balconies of the finished body. */
  private facade(top: number, shape: RoofShape): void {
    const { R, n, floors, y0 } = this;
    const k = look;
    const fh = (top - y0) / floors;
    const free = (i: number) => party[i]! <= 0;
    if (k.style === 'chalet' && floors > 1) {
      // along the whole gable, and once around on the largest ones
      let best = -1;
      let score = -1;
      for (let i = 0; i < n; i++) {
        if (!free(i)) continue;
        const l = this.setWall(i);
        if (l < 4.5) continue;
        const side = this.sideOf(this.fu(l / 2, 0), this.fw(l / 2, 0));
        const s = (side > 1 ? 10 : 0) + (i === this.front ? 6 : 0) + R();
        if (s > score) {
          score = s;
          best = i;
        }
      }
      if (best >= 0) {
        const l = this.setWall(best);
        for (let f = 1; f < Math.min(floors, 3); f++)
          this.balcony(0.15, l - 0.15, 1.05, y0 + f * fh, true, true);
        if (shape === 'gable' && this.sideOf(this.fu(l / 2, 0), this.fw(l / 2, 0)) > 1 && l > 7)
          this.balcony(l * 0.22, l * 0.78, 0.85, top + 0.15, true, true);
      }
      return;
    }
    if ((k.style === 'apartments' || k.style === 'highRise') && floors > 1) {
      // stacks on the two longest free walls
      let a = -1;
      let b = -1;
      let la = 0;
      let lb = 0;
      for (let i = 0; i < n; i++) {
        if (!free(i)) continue;
        const l = this.setWall(i);
        if (l > la) {
          b = a;
          lb = la;
          a = i;
          la = l;
        } else if (l > lb) {
          b = i;
          lb = l;
        }
      }
      let budget = k.style === 'highRise' ? 24 : 18;
      const deep = 1.5;
      for (const [w, l] of [
        [a, la],
        [b, R() < 0.5 ? lb : 0],
      ] as const) {
        if (w < 0 || l < 7) continue;
        this.setWall(w);
        const bays = Math.max(1, Math.round(l / k.bay));
        const bw = l / bays;
        const wide = bays > 5 ? 2 : 1;
        const step = wide + 1;
        for (let bay = 1; bay + wide <= bays && budget > 0; bay += step)
          for (let f = 1; f < floors && budget > 0; f++, budget--)
            this.balcony(bay * bw + 0.1, (bay + wide) * bw - 0.1, deep, y0 + f * fh, false, f < 2);
      }
      return;
    }
    if (k.style === 'house' && floors > 1 && R() < 0.4) {
      for (let i = 0; i < n; i++) {
        if (!free(i) || i === this.front) continue;
        const l = this.setWall(i);
        if (l < 6) continue;
        const bays = Math.max(1, Math.round(l / k.bay));
        const bw = l / bays;
        const wood = R() < 0.6;
        const save = k.wall;
        if (wood) k.wall = pick(TIMBER, R());
        this.balcony(bw * 0.1, bw * Math.min(bays, 2) - 0.1, 1.3, y0 + fh, wood, true);
        k.wall = save;
        break;
      }
    }
  }

  // ---------------------------------------------------------------- churches and towers

  private churchRoof(b: Building, yE: number, rise: number, wid: number, area: number): void {
    if (area < 28) return;
    // a tower of its own nearby?
    let tower = false;
    const e = this.eChurch;
    this.ctx.forNear(e[0]!, e[1]!, 45, b, (o, a) => {
      if (o.kind === BUILDING_KIND.worship && a < 150 && o.h > 17 && o.h > 1.7 * Math.sqrt(a)) tower = true;
    });
    if (tower) return;
    // ridge turret above the west front
    const s = 0.14;
    this.rp(0, s, 0.5, 0);
    const u = Q[0]!;
    const w = Q[2]!;
    const y = yE + rise;
    const r = clamp(wid * 0.12, 0.6, 1.3);
    this.au = u;
    this.aw = w;
    const k = look;
    this.out.use(L.plaster, k.wall);
    this.box(-r, r, -r, r, y - 1.2, y + r * 2.2, 1 | 2 | 4 | 32);
    this.out.use(L.shingle, k.roofPaint);
    this.spire(u, w, r * 1.18, y + r * 2.2, r * 5, 4);
    if (!this.lod) this.cross(u, w, y + r * 7.2, 1);
  }
  private readonly eChurch = [0, 0];

  /** Pyramid with `sides` faces, corners aligned with the wall frame. */
  private spire(u: number, w: number, r: number, y: number, h: number, sides: number): void {
    const { out, ru, rw } = this;
    const R = r / Math.cos(Math.PI / sides);
    const at = (i: number): [number, number] => {
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      const s = Math.cos(a) * R;
      const d = Math.sin(a) * R;
      return [u + ru * s - rw * d, w + rw * s + ru * d];
    };
    for (let i = 0; i < sides; i++) {
      const [a0, a1] = at(i);
      const [b0, b1] = at(i + 1);
      q(0, a0, y, a1);
      q(1, b0, y, b1);
      q(2, u, y + h, w);
      out.facet(3, (a0 + b0) / 2 - u, 0.2, (a1 + b1) / 2 - w);
    }
  }

  /** Onion dome: rings of a profile, each half as wide as told. */
  private onion(u: number, w: number, r: number, y: number, h: number): void {
    const { out } = this;
    const sides = this.lod ? 6 : 8;
    const prof = this.lod ? ONION_FAR : ONION;
    for (let k = 0; k + 1 < prof.length; k++) {
      const [ra, ya] = prof[k]!;
      const [rb, yb] = prof[k + 1]!;
      for (let i = 0; i < sides; i++) {
        const a = ((i + 0.5) / sides) * Math.PI * 2;
        const b = ((i + 1.5) / sides) * Math.PI * 2;
        const ca = Math.cos(a) * r * 1.1;
        const sa = Math.sin(a) * r * 1.1;
        const cb = Math.cos(b) * r * 1.1;
        const sb = Math.sin(b) * r * 1.1;
        q(0, u + ca * ra, y + ya * h, w + sa * ra);
        q(1, u + cb * ra, y + ya * h, w + sb * ra);
        q(2, u + cb * rb, y + yb * h, w + sb * rb);
        q(3, u + ca * rb, y + yb * h, w + sa * rb);
        out.facet(4, ca + cb, rb < ra ? 0.1 : -0.1, sa + sb);
      }
    }
  }

  private cross(u: number, w: number, y: number, s: number): void {
    this.au = u;
    this.aw = w;
    this.out.use(L.plaster, GOLD, 1.1);
    const t = 0.05 * s;
    this.box(-t, t, -t, t, y - 0.3, y + 1.5 * s, 1 | 2 | 4 | 32);
    this.box(-0.45 * s, 0.45 * s, -t, t, y + 0.85 * s, y + 0.85 * s + 2 * t, 1 | 8 | 16 | 32);
    this.out.use(L.metal, GOLD);
    this.spire(u, w, 0.18 * s, y - 0.35, 0.5, 4);
  }

  private churchTower(b: Building, area: number, e: number, nn: number, gMin: number, gMean: number): void {
    const { R, out, n } = this;
    const k = look;
    // parts stacked on this one reach higher: the top of the spire
    let tip = b.h;
    this.ctx.forNear(e, nn, 5, b, (o, a) => {
      if (o.kind === BUILDING_KIND.worship && a < area && o.h > tip) tip = o.h;
    });
    const side = Math.sqrt(area);
    const top = gMean + tip;
    const given = tip > b.h + 1.5;
    const type = side > 9 ? 0 : R();
    // needle spire, saddle roof, onion dome
    const spireH = given
      ? tip - b.h
      : type < 0.5
        ? clamp(tip * 0.36, 5, side * 3.2)
        : type < 0.75
          ? side * 0.75
          : side * 1.35;
    const y1 = top - spireH;
    facetY = y1;
    const y0 = this.y0;
    // storeys: plain shaft, belfry with louvred openings on top
    const belfry = Math.min(5.5, (y1 - y0) * 0.3);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const l = this.setWall(i);
      const low = Math.min(pg[i]!, pg[j]!, gMin) - 0.4;
      const us = l / 3;
      out.use(L.plaster, k.wall);
      out.shade(0.82, 1);
      this.panel(0, l, low, y1 - belfry, 0, us, 0, (y1 - belfry - low) / 3);
      if (l > 2.2) {
        out.use(L.winChurch + FIXED, k.wall);
        this.panel(0, l, y1 - belfry, y1, 0, l > 6.5 ? 2 : 1, 0, 1);
      } else this.panel(0, l, y1 - belfry, y1, 0, us, 0, belfry / 3);
      if (this.lod) continue;
      // string course, cornice, corner stones, clock
      out.use(L.stone, STONE);
      this.box(-0.06, l + 0.06, 0, 0.12, y1 - belfry - 0.12, y1 - belfry + 0.12, 1 | 8 | 16);
      this.box(-0.15, l + 0.15, 0, 0.28, y1 - 0.3, y1, 1 | 2 | 4 | 16);
      if (l > 3) this.clock(l / 2, y1 - belfry - Math.min(1.9, l * 0.36) - 0.3, Math.min(1.5, l * 0.3));
    }
    this.setWall(0);
    out.use(k.roof, k.roofPaint);
    if (n === 4 && !given && type >= 0.5 && type < 0.75) {
      this.quadCorners();
      const ends = { gable: k.gable, paint: k.gablePaint, eaves: k.eaves };
      k.gable = L.plaster;
      k.gablePaint = k.wall;
      k.thick = 0.16;
      k.roof = L.clay;
      this.roof('gable', y1, spireH - 0.16, 0.35, 0.35, 0.2, 0.2, 3);
      k.gable = ends.gable;
      this.rp(0, 0.5, 0.5, 0);
      if (!this.lod) this.cross(Q[0]!, Q[2]!, top, 0.8);
      return;
    }
    this.pitched = true;
    const r = side / 2 + 0.3;
    if (type >= 0.75) {
      out.use(L.metal, COPPER);
      this.onion(0, 0, r, y1, spireH);
    } else {
      // broad foot, then the needle: a bent pyramid
      const foot = spireH * 0.16;
      const r1 = r * 0.7;
      const sides = 4;
      for (let i = 0; i < sides; i++) {
        const a = ((i + 0.5) / sides) * Math.PI * 2;
        const c = ((i + 1.5) / sides) * Math.PI * 2;
        const m = Math.SQRT2;
        const px = (t: number, rr: number) => this.ru * Math.cos(t) * rr * m - this.rw * Math.sin(t) * rr * m;
        const pz = (t: number, rr: number) => this.rw * Math.cos(t) * rr * m + this.ru * Math.sin(t) * rr * m;
        q(0, px(a, r), y1, pz(a, r));
        q(1, px(c, r), y1, pz(c, r));
        q(2, px(c, r1), y1 + foot, pz(c, r1));
        q(3, px(a, r1), y1 + foot, pz(a, r1));
        out.facet(4, px(a, r) + px(c, r), 0.3, pz(a, r) + pz(c, r));
      }
      this.spire(0, 0, r1, y1 + foot, spireH - foot, 4);
    }
    if (!this.lod) this.cross(0, 0, top, 1.2);
  }

  /** Clock face on the current wall. */
  private clock(s: number, y: number, r: number): void {
    const { out } = this;
    const nu = -this.rw;
    const nw = this.ru;
    const disc = (rr: number, d: number) => {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const ss = s + Math.cos(a) * rr;
        q(i, this.fu(ss, d), y + Math.sin(a) * rr, this.fw(ss, d));
      }
      out.facet(12, nu, 0, nw);
    };
    out.use(L.metal, GOLD);
    disc(r, 0.04);
    out.use(L.plaster, lin(0x23313f));
    disc(r * 0.9, 0.055);
    out.use(L.plaster, GOLD, 1.2);
    for (const [ang, l, w] of [
      [0.9, 0.55, 0.09],
      [2.6, 0.8, 0.06],
    ] as const) {
      const c = Math.cos(ang) * r;
      const d = Math.sin(ang) * r;
      const px = (a: number, b: number) => s + c * a - d * b;
      const py = (a: number, b: number) => y + d * a + c * b;
      const at = (i: number, a: number, b: number) =>
        q(i, this.fu(px(a, b), 0.07), py(a, b), this.fw(px(a, b), 0.07));
      at(0, -0.12, -w);
      at(1, l, -w * 0.5);
      at(2, l, w * 0.5);
      at(3, -0.12, w);
      out.facet(4, nu, 0, nw);
    }
  }

  /** Castle and town towers with a steep hipped roof; chimneys and masts. */
  private tower(
    style: 'castle' | 'stack',
    gMin: number,
    top: number,
    u0: number,
    u1: number,
    w0: number,
    w1: number,
  ) {
    const { out, n } = this;
    const k = look;
    const castle = style === 'castle' && this.inset(0.2);
    const r = Math.min(u1 - u0, w1 - w0) / 2;
    const roofH = castle ? clamp(r * 1.5, 2.5, (top - this.y0) * 0.4) : 0;
    const y1 = top - roofH;
    facetY = y1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const l = this.setWall(i);
      const low = Math.min(pg[i]!, pg[j]!, gMin) - 0.4;
      out.use(k.plainUpper, k.wall);
      out.shade(0.8, castle ? 0.8 : 1);
      this.panel(0, l, low, y1, 0, l / 3, 0, (y1 - low) / 3);
      if (this.lod || !castle || l < 2.2) continue;
      // a few small windows, one above the other
      out.use(L.winStone + FIXED, k.wall);
      for (let y = this.y0 + 3.5; y + 1.6 < y1 - 0.6; y += 3.6) this.boxWindow(l / 2, y, 0.62, 1.35);
    }
    if (!castle) {
      out.use(L.gravel, CONCRETE);
      this.lid(pu, pw, y1);
      return;
    }
    this.pitched = true;
    // hipped roof of any footprint: overhanging ring → point
    out.use(k.roof, k.roofPaint);
    this.inset(-k.eaves);
    const drop = 0.35;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      q(0, inU[i]!, y1 - drop, inW[i]!);
      q(1, inU[j]!, y1 - drop, inW[j]!);
      q(2, 0, top, 0);
      out.use(k.roof, k.roofPaint);
      out.facet(3, inU[i]! + inU[j]!, 0.5, inW[i]! + inW[j]!);
      if (this.lod) continue;
      q(2, pu[j]!, y1 - drop + 0.05, pw[j]!);
      q(3, pu[i]!, y1 - drop + 0.05, pw[i]!);
      out.use(L.timber, k.soffit, 0.6);
      out.facet(4, 0, -1, 0);
    }
    if (!this.lod) this.cross(0, 0, top, 0.7);
  }

  private boxWindow(s: number, y: number, w: number, h: number): void {
    const d = 0.03;
    this.out.wall(
      this.fu(s - w, d),
      this.fw(s - w, d),
      this.fu(s + w, d),
      this.fw(s + w, d),
      y,
      y + h,
      0.262,
      0.738,
      0.235,
      0.86,
    );
  }

  private setPlace(e: number, n: number): void {
    this.eChurch[0] = e;
    this.eChurch[1] = n;
  }
}

const AWNINGS = pal(0xb5483a, 0x3f6b57, 0xe4d3a8, 0x3b5876, 0xd9d2c4);
/** Radius and height of an onion dome's outline (fractions). */
const ONION = [
  [0.96, 0],
  [0.62, 0.1],
  [0.6, 0.16],
  [0.86, 0.3],
  [0.8, 0.44],
  [0.42, 0.6],
  [0.14, 0.74],
  [0.05, 1],
] as const;
const ONION_FAR = [
  [0.96, 0],
  [0.62, 0.12],
  [0.86, 0.32],
  [0.36, 0.62],
  [0.05, 1],
] as const;

const area2garage = (s: BuildingStyle) => s === 'house' || s === 'villa' || s === 'apartments';

const gridU = new Float64Array(MAX_PTS);
const gridW = new Float64Array(MAX_PTS);
const cell = new Uint8Array(64);

/** Distinct coordinates (merged within 0.6 m), sorted, into `out`. */
function levels(a: Float64Array, n: number, out: Float64Array): number {
  const s = Array.prototype.slice.call(a, 0, n) as number[];
  s.sort((x, y) => x - y);
  let m = 0;
  for (const v of s) if (!m || v - out[m - 1]! > 0.6) out[m++] = v;
  // keep the outermost value of the last group
  out[m - 1] = Math.max(out[m - 1]!, s[n - 1]!);
  return m;
}

function inRing(u: number, w: number, n: number): boolean {
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++)
    if (pw[i]! > w !== pw[j]! > w && u < ((pu[j]! - pu[i]!) * (w - pw[i]!)) / (pw[j]! - pw[i]!) + pu[i]!)
      inside = !inside;
  return inside;
}

function convex4(u: Float64Array, w: Float64Array): boolean {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const a = (i + 1) & 3;
    const b = (i + 2) & 3;
    const c = (u[a]! - u[i]!) * (w[b]! - w[a]!) - (w[a]! - w[i]!) * (u[b]! - u[a]!);
    if (Math.abs(c) < 0.01) return false;
    if (s && Math.sign(c) !== s) return false;
    s = Math.sign(c);
  }
  return true;
}

function setQuad(
  c: Float64Array,
  ...v: [number, number, number, number, number, number, number, number]
): void {
  for (let i = 0; i < 8; i++) c[i] = v[i]!;
}

// ---------------------------------------------------------------- jobs

const SLICE_MS = 1;

/** Builds the merged geometry of a tile in slices of about 1 ms. */
export function* buildingsJob(
  list: readonly Building[],
  f: BuildingFrame,
  seed: number,
  stats?: BuildingStats,
  opts: BuildingOptions = {},
): Generator<void, THREE.BufferGeometry | null, void> {
  const out = sinks.pop() ?? new Sink();
  out.nv = out.ni = 0;
  try {
    const context = opts.context ?? contextOf(list);
    const builder = new Builder(out, f, context, seed, opts.style);
    const lod = opts.lod ?? 0;
    let pitched = 0;
    let t0 = performance.now();
    for (const b of list) {
      if (builder.add(b, lod)) pitched++;
      if (performance.now() - t0 > SLICE_MS) {
        yield;
        t0 = performance.now();
      }
    }
    if (stats) {
      stats.buildings += list.length;
      stats.gable += pitched;
      stats.triangles += out.triangles;
    }
    return out.finish();
  } finally {
    if (sinks.length < 2) sinks.push(out);
  }
}

const contexts = new WeakMap<readonly Building[], BuildingContext>();
function contextOf(list: readonly Building[]): BuildingContext {
  let c = contexts.get(list);
  if (!c) contexts.set(list, (c = new BuildingContext(list)));
  return c;
}

/** Merged, indexed geometry of the given buildings at once (see buildingsJob). */
export function buildingsGeometry(
  list: readonly Building[],
  f: BuildingFrame,
  seed: number,
  stats?: BuildingStats,
  opts: BuildingOptions = {},
): THREE.BufferGeometry | null {
  const job = buildingsJob(list, f, seed, stats, opts);
  for (;;) {
    const r = job.next();
    if (r.done) return r.value;
  }
}

// ---------------------------------------------------------------- material

const facadeUniforms = {
  uFacade: { value: null as THREE.DataArrayTexture | null },
  uFacadeReady: { value: 0 },
};

const VERTEX_PARS = /* glsl */ `
  attribute float layer;
  flat varying float vLayer;
  varying vec2 vFacadeUv;
`;

const FRAGMENT_PARS = /* glsl */ `
  uniform highp sampler2DArray uFacade;
  uniform float uFacadeReady;
  uniform float uWet;
  uniform float uSnow;
  uniform float uDusk;
  flat varying float vLayer;
  varying vec2 vFacadeUv;
  ${SKY_GLSL}
  const vec3 ACCENTS[${ACCENTS.length}] = vec3[](${ACCENTS.map(
    (h) =>
      `vec3(${lin(h)
        .map((x) => x.toFixed(4))
        .join(', ')})`,
  ).join(', ')});
  float facadeHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
`;

const FRAGMENT_COLOR = /* glsl */ `
  float fGlass = 0.0;
  float fCell = 0.0;
  {
    float code = floor(vLayer + 0.001);
    int accent = int((vLayer - code) * 16.0 + 0.5);
    bool fixedLook = code > 31.5;
    if (fixedLook) code -= 32.0;
    fCell = facadeHash(floor(vFacadeUv) + 0.5);
    // the same wall with flowers here, a blank bay there
    if (!fixedLook) {
      if (code == ${L.winShutter}.0) code = fCell < 0.34 ? ${L.winFlowers}.0 : fCell > 0.93 ? ${L.plaster}.0 : code;
      else if (code == ${L.winRiegel}.0) code = fCell < 0.3 ? ${L.riegel}.0 : code;
      else if (code == ${L.glazing}.0) code = fCell < 0.28 ? ${L.winModern}.0 : code;
      else if (code == ${L.winTimber}.0) code = fCell > 0.88 ? ${L.timber}.0 : code;
    }
    vec3 paint = vColor.rgb;
    float shade = vColor.a;
    if (uFacadeReady > 0.5) {
      vec4 t = texture(uFacade, vec3(vFacadeUv, code));
      // accent areas are stored in magenta, which nothing else is
      float key = max(0.0, min(t.r, t.b) - t.g);
      vec3 base = t.rgb - vec3(key, 0.0, key);
      float tint = clamp(t.a * 2.0 - 1.0, 0.0, 1.0);
      fGlass = clamp(1.0 - 2.0 * t.a, 0.0, 1.0);
      paint = base * mix(vec3(1.0), paint * ${(1 / PAINT_ALBEDO).toFixed(3)}, tint)
        + key * ACCENTS[accent] * ${(1 / PAINT_ALBEDO).toFixed(3)};
      paint *= mix(1.0, 0.75 + 0.5 * fract(fCell * 7.3), fGlass);
    }
    diffuseColor.rgb = paint * shade;
  }
`;

/** After the normal is known: snow, wetness, reflections and lit windows. */
const FRAGMENT_SURFACE = /* glsl */ `
  {
    vec3 N = inverseTransformDirection(normal, viewMatrix);
    float up = clamp(N.y, 0.0, 1.0);
    diffuseColor.rgb *= 1.0 - uWet * mix(0.12, 0.42, up);
    if (uSnow > 0.001) {
      float cover = smoothstep(0.25, 0.6, up + 0.12 * (facadeHash(floor(vFacadeUv * 24.0)) - 0.5)) * uSnow;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.96), min(1.0, cover * 1.1));
    }
    if (fGlass > 0.02) {
      vec3 V = normalize(vFogRay);
      vec3 r = reflect(V, N);
      float fresnel = 0.09 + 0.6 * pow(1.0 - clamp(-dot(V, N), 0.0, 1.0), 4.0);
      vec3 sky = skyRadiance(normalize(vec3(r.x, abs(r.y) + 0.04, r.z)));
      totalEmissiveRadiance += fGlass * sky * fresnel * mix(0.35, 1.0, smoothstep(-0.25, 0.05, r.y));
      if (uDusk > 0.01) {
        float lit = step(fract(fCell * 13.7), 0.55) * smoothstep(fract(fCell * 5.1) * 0.7, 1.0, uDusk);
        totalEmissiveRadiance += fGlass * lit * mix(vec3(1.0, 0.42, 0.11), vec3(1.0, 0.6, 0.26), fract(fCell * 3.3))
          * (0.2 + 1.6 * min(diffuseColor.r, 0.6));
      }
    }
  }
`;

let material: THREE.MeshLambertMaterial | null = null;

/** The one material of all buildings (shared, never disposed). Tinted flat until loadFacades() is done. */
export function createBuildingMaterial(): THREE.Material {
  if (material) return material;
  if (!facadeUniforms.uFacade.value) {
    const blank = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1);
    blank.needsUpdate = true;
    facadeUniforms.uFacade.value = blank;
  }
  return (material = worldMaterial(
    new THREE.MeshLambertMaterial({ vertexColors: true }),
    'building',
    (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n  vLayer = layer;\n  vFacadeUv = uv;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
        .replace('#include <color_fragment>', FRAGMENT_COLOR)
        .replace('#include <emissivemap_fragment>', FRAGMENT_SURFACE);
    },
    facadeUniforms,
  ));
}

async function pixels(url: string): Promise<ImageData> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}

let loading: Promise<void> | null = null;

/** Fetches the facade modules once and switches all buildings to them. */
export function loadFacades(): Promise<void> {
  return (loading ??= (async () => {
    const [rgb, mask] = await Promise.all([
      pixels(new URL('../assets/facades.webp', import.meta.url).href),
      pixels(new URL('../assets/facades-mask.webp', import.meta.url).href),
    ]);
    const S = TILE_PX;
    const data = new Uint8Array(S * S * LAYER_COUNT * 4);
    const src = rgb.data;
    const msk = mask.data;
    for (let l = 0; l < LAYER_COUNT; l++)
      for (let y = 0; y < S; y++) {
        // v runs upwards
        let o = (l * S + (S - 1 - y)) * S * 4;
        let i = (l * S + y) * S * 4;
        let m = (l * S + y) * S * 8;
        for (let x = 0; x < S; x++, o += 4, i += 4, m += 4) {
          const accent = msk[m + S * 4]! / 255;
          const lum = (src[i]! + src[i + 1]! + src[i + 2]!) / 3;
          data[o] = src[i]! + (lum - src[i]!) * accent;
          data[o + 1] = src[i + 1]! * (1 - accent);
          data[o + 2] = src[i + 2]! + (lum - src[i + 2]!) * accent;
          data[o + 3] = msk[m]!;
        }
      }
    const t = new THREE.DataArrayTexture(data, S, S, LAYER_COUNT);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    // the pixels stay in memory: every ride has its own renderer and uploads them again
    t.needsUpdate = true;
    createBuildingMaterial();
    facadeUniforms.uFacade.value!.dispose();
    facadeUniforms.uFacade.value = t;
    facadeUniforms.uFacadeReady.value = 1;
  })());
}
