/**
 * Terrain files produced by scripts/build-routes.mjs: deflate-raw compressed
 *   [u32 headerLength][header JSON][grid sections…]
 * with elevation grids (Int16 row deltas in decimetres) and land-cover grids (run-length u8).
 * Sample (i, j) of a grid lies at E = e0 + i·cell, N = n0 − j·cell (LV95, metres).
 */

export const COVER = { open: 0, forest: 1, openForest: 2, settlement: 3, water: 4, rock: 5 } as const;
export type CoverClass = (typeof COVER)[keyof typeof COVER];

export interface GridSpec {
  e0: number;
  n0: number;
  cell: number;
  cols: number;
  rows: number;
}

export interface HeightGrid extends GridSpec {
  h: Float32Array;
}

export interface CoverGrid extends GridSpec {
  c: Uint8Array;
}

export interface Landmark {
  kind: 'antenna';
  name: string;
  e: number;
  n: number;
}

/** A town sign (Ortstafel) where the route enters or leaves a locality (SPEC §8.5). */
export interface TownSign {
  name: string;
  kind: 'enter' | 'leave';
  /** LV95 position on the build track. */
  e: number;
  n: number;
  /** Distance along the build track (m); the course may measure slightly differently (see trackLengthM). */
  d: number;
}

/** Building kinds from the base map (see routes/terrain/features.ts). */
export const BUILDING_KIND = { generic: 0, worship: 1, tower: 2, highRise: 3, greenhouse: 4 } as const;

export interface Building {
  /** Footprint vertices as LV95 E, N pairs (open ring, any winding). */
  pts: Float64Array;
  /** Height above ground (m). */
  h: number;
  /** Height of the lowest part above ground (m), > 0 for raised parts. */
  minH: number;
  kind: number;
}

/**
 * 'high' (the default): 10 m / 50 m grids, land cover 5 m (coarser where a route is too large), real buildings,
 * single trees and town signs. 'standard' (older files): 20 m / 100 m grids, land cover 10 m.
 */
export type TerrainDetail = 'standard' | 'high';

export interface TerrainData {
  routeId: string;
  detail: TerrainDetail;
  near: HeightGrid;
  far: HeightGrid;
  coverNear: CoverGrid;
  coverFar: CoverGrid;
  landmarks: Landmark[];
  buildings: Building[];
  /** Single trees as LV95 E, N pairs. */
  trees: Float64Array;
  towns: TownSign[];
  /** Length of the track the terrain was built for (m), 0 if unknown. */
  trackLengthM: number;
}

interface HeaderGrid extends GridSpec {
  name: string;
  kind: 'height' | 'cover';
  encoding: 'delta-i16-dm' | 'rle-u8';
  byteOffset: number;
  byteLength: number;
  first?: number;
}

interface HeaderExtra {
  name: 'buildings' | 'trees';
  encoding: 'i32-dm';
  /** Coordinates are decimetres relative to (e0, n0), y pointing south. */
  e0: number;
  n0: number;
  byteOffset: number;
  byteLength: number;
}

interface Header {
  format: string;
  version: number;
  routeId: string;
  detail?: TerrainDetail;
  grids: HeaderGrid[];
  extras?: HeaderExtra[];
  landmarks: Landmark[];
  towns?: TownSign[];
  trackLengthM?: number;
}

function decodeHeights(bytes: Uint8Array, g: HeaderGrid): Float32Array {
  const d = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const dm = new Int32Array(d.length);
  for (let r = 0; r < g.rows; r++)
    for (let c = 0; c < g.cols; c++) {
      const k = r * g.cols + c;
      if (k === 0) dm[k] = g.first ?? 0;
      else dm[k] = (c > 0 ? dm[k - 1]! : dm[k - g.cols]!) + d[k]!;
    }
  const h = new Float32Array(dm.length);
  for (let k = 0; k < dm.length; k++) h[k] = dm[k]! / 10;
  return h;
}

function decodeRle(bytes: Uint8Array, count: number): Uint8Array {
  const out = new Uint8Array(count);
  let k = 0;
  for (let i = 0; i + 1 < bytes.length && k < count; i += 2) {
    out.fill(bytes[i]!, k, Math.min(count, k + bytes[i + 1]!));
    k += bytes[i + 1]!;
  }
  return out;
}

function int32s(bytes: Uint8Array): Int32Array {
  return new Int32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

/** [count, then per building n, h, minH, kind, x0, y0, Δx, Δy …] in decimetres. */
export function decodeBuildings(bytes: Uint8Array, e0: number, n0: number): Building[] {
  const d = int32s(bytes);
  const out: Building[] = [];
  let k = 1;
  for (let b = 0; b < (d[0] ?? 0); b++) {
    const n = d[k++]!;
    const h = d[k++]! / 10;
    const minH = d[k++]! / 10;
    const kind = d[k++]!;
    const pts = new Float64Array(n * 2);
    let x = 0;
    let y = 0;
    for (let i = 0; i < n; i++) {
      x += d[k++]!;
      y += d[k++]!;
      pts[i * 2] = e0 + x / 10;
      pts[i * 2 + 1] = n0 - y / 10;
    }
    out.push({ pts, h, minH, kind });
  }
  return out;
}

/** [count, x0, y0, Δx, Δy …] in decimetres → LV95 E, N pairs. */
export function decodeTrees(bytes: Uint8Array, e0: number, n0: number): Float64Array {
  const d = int32s(bytes);
  const count = d[0] ?? 0;
  const out = new Float64Array(count * 2);
  let x = 0;
  let y = 0;
  for (let i = 0; i < count; i++) {
    x += d[1 + i * 2]!;
    y += d[2 + i * 2]!;
    out[i * 2] = e0 + x / 10;
    out[i * 2 + 1] = n0 - y / 10;
  }
  return out;
}

/** Parse an already-inflated terrain file. */
export function parseTerrain(buf: Uint8Array): TerrainData {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const hl = view.getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + hl))) as Header;
  if (header.format !== 'velostube-terrain' || header.version !== 1)
    throw new Error('unknown terrain format');
  const base = 4 + hl;
  const grid = (name: string) => {
    const g = header.grids.find((x) => x.name === name);
    if (!g) throw new Error(`terrain grid ${name} missing`);
    return { g, bytes: buf.subarray(base + g.byteOffset, base + g.byteOffset + g.byteLength) };
  };
  const spec = (g: HeaderGrid): GridSpec => ({
    e0: g.e0,
    n0: g.n0,
    cell: g.cell,
    cols: g.cols,
    rows: g.rows,
  });
  const hg = (name: string): HeightGrid => {
    const { g, bytes } = grid(name);
    return { ...spec(g), h: decodeHeights(bytes, g) };
  };
  const cg = (name: string): CoverGrid => {
    const { g, bytes } = grid(name);
    return { ...spec(g), c: decodeRle(bytes, g.cols * g.rows) };
  };
  const extra = (name: HeaderExtra['name']) => {
    const x = header.extras?.find((g) => g.name === name);
    return x ? { x, bytes: buf.subarray(base + x.byteOffset, base + x.byteOffset + x.byteLength) } : null;
  };
  const b = extra('buildings');
  const t = extra('trees');
  return {
    routeId: header.routeId,
    detail: header.detail ?? 'standard',
    near: hg('near'),
    far: hg('far'),
    coverNear: cg('coverNear'),
    coverFar: cg('coverFar'),
    landmarks: header.landmarks ?? [],
    buildings: b ? decodeBuildings(b.bytes, b.x.e0, b.x.n0) : [],
    trees: t ? decodeTrees(t.bytes, t.x.e0, t.x.n0) : new Float64Array(0),
    towns: header.towns ?? [],
    trackLengthM: header.trackLengthM ?? 0,
  };
}

/** Bilinear height, or null outside the grid. */
export function gridHeight(g: HeightGrid, e: number, n: number): number | null {
  const x = (e - g.e0) / g.cell;
  const y = (g.n0 - n) / g.cell;
  if (x < 0 || y < 0 || x > g.cols - 1 || y > g.rows - 1) return null;
  const i = Math.min(g.cols - 2, Math.floor(x));
  const j = Math.min(g.rows - 2, Math.floor(y));
  const fx = x - i;
  const fy = y - j;
  const k = j * g.cols + i;
  const a = g.h[k]!;
  const b = g.h[k + 1]!;
  const c = g.h[k + g.cols]!;
  const d = g.h[k + g.cols + 1]!;
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Nearest land-cover class, or null outside the grid. */
export function gridCover(g: CoverGrid, e: number, n: number): number | null {
  const i = Math.round((e - g.e0) / g.cell);
  const j = Math.round((g.n0 - n) / g.cell);
  if (i < 0 || j < 0 || i >= g.cols || j >= g.rows) return null;
  return g.c[j * g.cols + i]!;
}

/** LV95 extent of a grid's samples. */
export function gridExtent(g: GridSpec): { minE: number; maxE: number; minN: number; maxN: number } {
  return { minE: g.e0, maxE: g.e0 + (g.cols - 1) * g.cell, minN: g.n0 - (g.rows - 1) * g.cell, maxN: g.n0 };
}

const cache = new Map<string, Promise<TerrainData>>();

/** Fetch + inflate + parse (cached per URL). */
export function loadTerrain(url: string): Promise<TerrainData> {
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      const res = await fetch(url);
      if (!res.ok || !res.body) throw new Error(`terrain HTTP ${res.status}`);
      const stream = res.body.pipeThrough(new DecompressionStream('deflate-raw'));
      return parseTerrain(new Uint8Array(await new Response(stream).arrayBuffer()));
    })();
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

async function inflateParse(bytes: Uint8Array): Promise<TerrainData> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return parseTerrain(new Uint8Array(await new Response(stream).arrayBuffer()));
}

/**
 * Inflate + parse a compressed terrain file held in memory (imported or public routes), cached per key.
 * `routeId` overrides the id in the file: a public route reuses the terrain its rider built under another id.
 */
export function loadTerrainBytes(key: string, bytes: Uint8Array, routeId?: string): Promise<TerrainData> {
  let p = cache.get(key);
  if (!p) {
    p = inflateParse(bytes).then((t) => (routeId ? { ...t, routeId } : t));
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

/** Inflate + parse without caching (validation, admin preview). */
export function inflateTerrain(bytes: Uint8Array): Promise<TerrainData> {
  return inflateParse(bytes);
}
