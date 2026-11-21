/**
 * Terrain for a route (SPEC §8.5): built in the browser for imported routes, and by scripts/build-routes.mjs
 * (which runs this module) for the built-in ones.
 *
 * Elevation grids from the swisstopo profile service (swissALTI3D), land cover from the VECTOR25 primary surfaces
 * (WMS), and with the 'high' detail (the default) real buildings, single trees and town signs from the base-map
 * vector tiles (features.ts); packed and deflate-compressed for parseTerrain(). All services allow CORS.
 *
 * For routes of any shape and length:
 * - the near grid is only fetched within NEAR_MASK_M of the track (the rest is filled from the far grid), and
 *   near land cover only where the track comes within COVER_MASK_M of a WMS piece;
 * - grid spacings grow for very large routes so memory and the number of requests stay bounded (the finest
 *   spacing of the detail profile that fits; planTerrain() returns null when even the coarsest does not);
 * - the distance to the track comes from a chamfer distance transform on a 100 m raster.
 */
import { COVER, type GridSpec, type Landmark, type TerrainDetail } from '@/world/terrain/data';
import type { FetchLike } from '../elevation';
import {
  BUILDING_RADIUS_M,
  TrackIndex,
  tileFeatures,
  tilesFor,
  tileUrl,
  townSigns,
  type En,
  type Place,
  type RawBuilding,
  type Settlement,
  type TownSign,
} from './features';
import { decodePng } from './png';

export const PROFILE_URL = 'https://api3.geo.admin.ch/rest/services/profile.json';
export const PROFILE_PROXY_URL = '/api/elevation';
export const WMS_URL = 'https://wms.geo.admin.ch/';

const NEAR_MARGIN_M = 1600;
const FAR_MARGIN_M = 12000;
const NEAR_ALIGN = 400;
const FAR_ALIGN = 4000;
/** The app loads near tiles up to ~1.9 km from the rider; beyond this the near grid is never seen up close. */
export const NEAR_MASK_M = 2300;
const COVER_MASK_M = 2500;
/**
 * Detail profiles: grid spacings tried from fine to coarse (m). 'high' (the default) also adds the vector-tile
 * features (buildings, single trees, town signs); 'standard' is the former default (no features).
 */
const DETAIL: Record<
  TerrainDetail,
  { near: number[]; far: number[]; cover: number[]; maxFar: number; features: boolean }
> = {
  high: {
    near: [10, 20, 25, 40, 50],
    far: [50, 100, 200, 400],
    cover: [5, 10, 20, 25, 40, 50],
    maxFar: 1_000_000,
    features: true,
  },
  standard: {
    near: [20, 25, 40, 50],
    far: [100, 200, 400],
    cover: [10, 20, 25, 40, 50],
    maxFar: 400_000,
    features: false,
  },
};
/** Whole near grid (incl. points filled from the far grid): bounds the memory of the decoded terrain. */
const MAX_NEAR_CELLS = 8_000_000;
/** Near points actually fetched (≈ 1200 requests). */
const MAX_NEAR_FETCH = 2_400_000;
const MAX_COVER_CELLS = 16_000_000;
/** Vector tiles are fetched within this distance of the track (buildings + 1 km for locality names). */
const TILE_RADIUS_M = BUILDING_RADIUS_M + 1000;
const BATCH = 1990;
const WMS_PIECE = 1000;
const DIST_STEP = 100;

export interface TrackPoint {
  e: number;
  n: number;
}

export interface TerrainPlan {
  near: GridSpec;
  far: GridSpec;
  coverNear: GridSpec;
  coverFar: GridSpec;
  /** Vector tiles for buildings, trees and town signs ('high' only). */
  tiles: [number, number][];
  detail: TerrainDetail;
  /** Estimated number of HTTP requests. */
  requests: number;
}

export type BuildPhase = 'far' | 'near' | 'cover' | 'features' | 'pack';

export interface BuildOptions {
  routeId: string;
  /** Default 'high'. */
  detail?: TerrainDetail;
  /** Landmarks to place (built-in routes), kept as given. */
  landmarks?: Landmark[];
  fetcher?: FetchLike;
  onProgress?: (fraction: number, phase: BuildPhase) => void;
  signal?: AbortSignal;
  /** Parallel requests (default 3). */
  concurrency?: number;
  /** Base delay of the retry back-off (ms, default 800). */
  retryDelayMs?: number;
}

function alignedGrid(
  minE: number,
  minN: number,
  maxE: number,
  maxN: number,
  cell: number,
  align: number,
): GridSpec {
  const e0 = Math.floor(minE / align) * align;
  const s0 = Math.floor(minN / align) * align;
  const e1 = Math.ceil(maxE / align) * align;
  const n1 = Math.ceil(maxN / align) * align;
  return { e0, n0: n1, cell, cols: Math.round((e1 - e0) / cell) + 1, rows: Math.round((n1 - s0) / cell) + 1 };
}

function coverFor(g: GridSpec, cell: number): GridSpec {
  const w = (g.cols - 1) * g.cell;
  const h = (g.rows - 1) * g.cell;
  return { e0: g.e0 + cell / 2, n0: g.n0 - cell / 2, cell, cols: w / cell, rows: h / cell };
}

// ---------- distance to the track ----------

/** Chamfer distance field (m) from the track over a box; accurate to a few % (enough for masks). */
export class TrackDistance {
  private readonly cols: number;
  private readonly rows: number;
  private readonly d: Float32Array;

  constructor(
    track: TrackPoint[],
    private readonly minE: number,
    private readonly minN: number,
    maxE: number,
    maxN: number,
    private readonly step = DIST_STEP,
  ) {
    const cols = (this.cols = Math.ceil((maxE - minE) / step) + 1);
    const rows = (this.rows = Math.ceil((maxN - minN) / step) + 1);
    const d = (this.d = new Float32Array(cols * rows).fill(Infinity));
    for (const p of track) {
      const i = Math.round((p.e - minE) / step);
      const j = Math.round((p.n - minN) / step);
      if (i < 0 || j < 0 || i >= cols || j >= rows) continue;
      const k = j * cols + i;
      const dd = Math.hypot(p.e - (minE + i * step), p.n - (minN + j * step));
      if (dd < d[k]!) d[k] = dd;
    }
    const o = step;
    const dg = step * Math.SQRT2;
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        let v = d[k]!;
        if (i > 0) v = Math.min(v, d[k - 1]! + o);
        if (j > 0) {
          v = Math.min(v, d[k - cols]! + o);
          if (i > 0) v = Math.min(v, d[k - cols - 1]! + dg);
          if (i < cols - 1) v = Math.min(v, d[k - cols + 1]! + dg);
        }
        d[k] = v;
      }
    for (let j = rows - 1; j >= 0; j--)
      for (let i = cols - 1; i >= 0; i--) {
        const k = j * cols + i;
        let v = d[k]!;
        if (i < cols - 1) v = Math.min(v, d[k + 1]! + o);
        if (j < rows - 1) {
          v = Math.min(v, d[k + cols]! + o);
          if (i < cols - 1) v = Math.min(v, d[k + cols + 1]! + dg);
          if (i > 0) v = Math.min(v, d[k + cols - 1]! + dg);
        }
        d[k] = v;
      }
  }

  /** Distance (m) from (e, n) to the track; Infinity outside the box. */
  at(e: number, n: number): number {
    const i = Math.round((e - this.minE) / this.step);
    const j = Math.round((n - this.minN) / this.step);
    if (i < 0 || j < 0 || i >= this.cols || j >= this.rows) return Infinity;
    return this.d[j * this.cols + i]!;
  }

  /** Smallest distance over a box (sampled on the raster). */
  minOver(minE: number, minN: number, maxE: number, maxN: number): number {
    const i0 = Math.max(0, Math.floor((minE - this.minE) / this.step));
    const i1 = Math.min(this.cols - 1, Math.ceil((maxE - this.minE) / this.step));
    const j0 = Math.max(0, Math.floor((minN - this.minN) / this.step));
    const j1 = Math.min(this.rows - 1, Math.ceil((maxN - this.minN) / this.step));
    let best = Infinity;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const v = this.d[j * this.cols + i]!;
        if (v < best) best = v;
      }
    return best;
  }
}

function nearExtent(g: GridSpec) {
  return { minE: g.e0, maxE: g.e0 + (g.cols - 1) * g.cell, minN: g.n0 - (g.rows - 1) * g.cell, maxN: g.n0 };
}

// ---------- planning ----------

function bbox(track: TrackPoint[]): [number, number, number, number] {
  let minE = Infinity;
  let minN = Infinity;
  let maxE = -Infinity;
  let maxN = -Infinity;
  for (const p of track) {
    if (p.e < minE) minE = p.e;
    if (p.e > maxE) maxE = p.e;
    if (p.n < minN) minN = p.n;
    if (p.n > maxN) maxN = p.n;
  }
  return [minE, minN, maxE, maxN];
}

function nearFetchCount(g: GridSpec, dist: TrackDistance): number {
  // Count on the 100 m raster, scaled to the grid spacing.
  const ext = nearExtent(g);
  let inside = 0;
  for (let n = ext.minN; n <= ext.maxN; n += DIST_STEP)
    for (let e = ext.minE; e <= ext.maxE; e += DIST_STEP) if (dist.at(e, n) <= NEAR_MASK_M) inside++;
  return Math.round(inside * (DIST_STEP / g.cell) ** 2);
}

function coverPieces(
  g: GridSpec,
  dist: TrackDistance | null,
): { r0: number; c0: number; rows: number; cols: number }[] {
  const out = [];
  for (let r0 = 0; r0 < g.rows; r0 += WMS_PIECE)
    for (let c0 = 0; c0 < g.cols; c0 += WMS_PIECE) {
      const cols = Math.min(WMS_PIECE, g.cols - c0);
      const rows = Math.min(WMS_PIECE, g.rows - r0);
      if (dist) {
        const minE = g.e0 + c0 * g.cell;
        const maxN = g.n0 - r0 * g.cell;
        if (dist.minOver(minE, maxN - rows * g.cell, minE + cols * g.cell, maxN) > COVER_MASK_M) continue;
      }
      out.push({ r0, c0, rows, cols });
    }
  return out;
}

/** Grids for a track, or null when the route is too large for a terrain file. */
export function planTerrain(
  track: TrackPoint[],
  detail: TerrainDetail = 'high',
): (TerrainPlan & { dist: TrackDistance }) | null {
  if (track.length < 2) return null;
  const profile = DETAIL[detail];
  const [minE, minN, maxE, maxN] = bbox(track);
  let far: GridSpec | null = null;
  for (const cell of profile.far) {
    const g = alignedGrid(
      minE - FAR_MARGIN_M,
      minN - FAR_MARGIN_M,
      maxE + FAR_MARGIN_M,
      maxN + FAR_MARGIN_M,
      cell,
      FAR_ALIGN,
    );
    if (g.cols * g.rows <= profile.maxFar) {
      far = g;
      break;
    }
  }
  if (!far) return null;
  const probe = alignedGrid(
    minE - NEAR_MARGIN_M,
    minN - NEAR_MARGIN_M,
    maxE + NEAR_MARGIN_M,
    maxN + NEAR_MARGIN_M,
    profile.near[0]!,
    NEAR_ALIGN,
  );
  const pe = nearExtent(probe);
  const dist = new TrackDistance(track, pe.minE, pe.minN, pe.maxE, pe.maxN);
  let near: GridSpec | null = null;
  let fetch = 0;
  for (const cell of profile.near) {
    const g = alignedGrid(
      minE - NEAR_MARGIN_M,
      minN - NEAR_MARGIN_M,
      maxE + NEAR_MARGIN_M,
      maxN + NEAR_MARGIN_M,
      cell,
      NEAR_ALIGN,
    );
    if (g.cols * g.rows > MAX_NEAR_CELLS) continue;
    fetch = nearFetchCount(g, dist);
    if (fetch <= MAX_NEAR_FETCH) {
      near = g;
      break;
    }
  }
  if (!near) return null;
  let coverNear: GridSpec | null = null;
  for (const cell of profile.cover) {
    if (cell < near.cell / 2) continue;
    const g = coverFor(near, cell);
    if (g.cols * g.rows <= MAX_COVER_CELLS) {
      coverNear = g;
      break;
    }
  }
  if (!coverNear) return null;
  const coverFar = coverFor(far, far.cell);
  const tiles = profile.features ? tilesFor(nearExtent(near), (e, n) => dist.at(e, n), TILE_RADIUS_M) : [];
  const requests =
    Math.ceil((far.cols * far.rows) / BATCH) +
    Math.ceil(fetch / BATCH) +
    coverPieces(coverNear, dist).length +
    coverPieces(coverFar, null).length +
    tiles.length;
  return { near, far, coverNear, coverFar, tiles, detail, requests, dist };
}

// ---------- HTTP ----------

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason ?? new DOMException('aborted', 'AbortError'));
      },
      { once: true },
    );
  });

async function fetchRetry(
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
  opts: { signal?: AbortSignal; retryDelayMs: number; fallbackUrl?: string },
): Promise<Response>;
async function fetchRetry(
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
  opts: { signal?: AbortSignal; retryDelayMs: number; fallbackUrl?: string; missingOk: true },
): Promise<Response | null>;
async function fetchRetry(
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
  opts: { signal?: AbortSignal; retryDelayMs: number; fallbackUrl?: string; missingOk?: boolean },
): Promise<Response | null> {
  let wait = opts.retryDelayMs;
  let useFallback = false;
  for (let k = 0; ; k++) {
    opts.signal?.throwIfAborted();
    let res: Response | null = null;
    try {
      const target = useFallback && opts.fallbackUrl ? opts.fallbackUrl : url;
      res = await fetcher(target, { ...init, ...(opts.signal ? { signal: opts.signal } : {}) });
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      // Network-level failure (blocked, offline): alternate with the Worker proxy if there is one.
      if (opts.fallbackUrl) useFallback = !useFallback;
      if (k >= 5) throw err;
    }
    if (res) {
      if (res.ok) return res;
      if (opts.missingOk && (res.status === 404 || res.status === 204)) return null;
      if (k >= 5 || (res.status < 500 && res.status !== 429)) throw new Error(`swisstopo HTTP ${res.status}`);
    }
    await sleep(wait, opts.signal);
    wait *= 2;
  }
}

async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed: unknown = null;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length && !failed) {
      const item = items[next++]!;
      try {
        await fn(item);
      } catch (err) {
        failed ??= err;
      }
    }
  });
  await Promise.all(workers);
  if (failed) throw failed;
}

interface ProfilePoint {
  dist: number;
  alts?: { COMB?: number; DTM2?: number; DTM25?: number };
}

// ---------- build ----------

export async function buildTerrain(track: TrackPoint[], opts: BuildOptions): Promise<Uint8Array> {
  const plan = planTerrain(track, opts.detail ?? 'high');
  if (!plan) throw new Error('too_large');
  const fetcher: FetchLike = opts.fetcher ?? ((u, i) => fetch(u, i));
  const conc = opts.concurrency ?? 3;
  const retryDelayMs = opts.retryDelayMs ?? 800;
  const signal = opts.signal;
  const { near, far, coverNear, coverFar, dist } = plan;
  let done = 0;
  let phase: BuildPhase = 'far';
  const tick = () => {
    done++;
    opts.onProgress?.(Math.min(0.99, done / plan.requests), phase);
  };
  opts.onProgress?.(0, 'far');

  /** Heights along a polyline (≤ BATCH vertices), one per vertex. */
  const profile = async (coords: [number, number][]): Promise<Float32Array> => {
    const out = new Float32Array(coords.length).fill(NaN);
    const q = `?sr=2056&distinct_points=true&nb_points=${coords.length}`;
    const res = await fetchRetry(
      fetcher,
      PROFILE_URL + q,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'LineString',
          coordinates: coords.map(([e, n]) => [+e.toFixed(2), +n.toFixed(2)]),
        }),
      },
      { ...(signal ? { signal } : {}), retryDelayMs, fallbackUrl: PROFILE_PROXY_URL + q },
    );
    const prof = (await res.json()) as ProfilePoint[];
    if (!Array.isArray(prof) || prof.length === 0) throw new Error('swisstopo profile: empty response');
    const alt = (p: ProfilePoint) => p.alts?.COMB ?? p.alts?.DTM2 ?? p.alts?.DTM25 ?? NaN;
    let acc = 0;
    let j = 0;
    for (let i = 0; i < coords.length; i++) {
      if (i > 0) acc += Math.hypot(coords[i]![0] - coords[i - 1]![0], coords[i]![1] - coords[i - 1]![1]);
      while (j < prof.length - 2 && prof[j + 1]!.dist < acc) j++;
      const a = prof[j]!;
      const b = prof[j + 1] ?? a;
      const span = b.dist - a.dist;
      const t = span > 0 ? Math.max(0, Math.min(1, (acc - a.dist) / span)) : 0;
      const ha = alt(a);
      const hb = alt(b);
      out[i] =
        Number.isFinite(ha) && Number.isFinite(hb) ? ha + (hb - ha) * t : Number.isFinite(ha) ? ha : hb;
    }
    return out;
  };

  /** Sample (i, j) at E = e0 + i·cell, N = n0 − j·cell; rows as zig-zag polylines; skip → fill(e, n). */
  const heightGrid = async (
    g: GridSpec,
    skip?: (e: number, n: number) => boolean,
    fill?: (e: number, n: number) => number,
  ): Promise<Float32Array> => {
    const h = new Float32Array(g.cols * g.rows).fill(NaN);
    const want: number[] = [];
    for (let r = 0; r < g.rows; r++) {
      const flip = r % 2 === 1;
      for (let c = 0; c < g.cols; c++) {
        const cc = flip ? g.cols - 1 - c : c;
        const e = g.e0 + cc * g.cell;
        const n = g.n0 - r * g.cell;
        const k = r * g.cols + cc;
        if (skip?.(e, n)) h[k] = fill!(e, n);
        else want.push(k);
      }
    }
    const batches: number[][] = [];
    for (let s = 0; s < want.length; s += BATCH) batches.push(want.slice(s, s + BATCH));
    await pool(batches, conc, async (batch) => {
      const v = await profile(
        batch.map((k) => [g.e0 + (k % g.cols) * g.cell, g.n0 - Math.floor(k / g.cols) * g.cell]),
      );
      batch.forEach((k, i) => (h[k] = v[i]!));
      tick();
    });
    // Outside Switzerland the service has no data: fill holes from valid neighbours, then the lowest value.
    for (let pass = 0; pass < 4; pass++)
      for (let k = 0; k < h.length; k++) {
        if (Number.isFinite(h[k]!)) continue;
        const c = k % g.cols;
        let sum = 0;
        let cnt = 0;
        for (const q of [k - 1, k + 1, k - g.cols, k + g.cols])
          if (q >= 0 && q < h.length && Math.abs((q % g.cols) - c) <= 1 && Number.isFinite(h[q]!)) {
            sum += h[q]!;
            cnt++;
          }
        if (cnt) h[k] = sum / cnt;
      }
    let low = Infinity;
    for (const x of h) if (Number.isFinite(x) && x < low) low = x;
    if (!Number.isFinite(low)) throw new Error('swisstopo: no elevation data for this area');
    for (let k = 0; k < h.length; k++) if (!Number.isFinite(h[k]!)) h[k] = low;
    return h;
  };

  const PALETTE: [[number, number, number], number][] = [
    [[255, 247, 235], COVER.open],
    [[208, 255, 208], COVER.forest],
    [[128, 180, 0], COVER.openForest],
    [[255, 190, 190], COVER.settlement],
    [[187, 252, 255], COVER.water],
    [[82, 209, 255], COVER.water],
    [[210, 210, 210], COVER.rock],
  ];

  const coverGrid = async (g: GridSpec, d: TrackDistance | null): Promise<Uint8Array> => {
    const out = new Uint8Array(g.cols * g.rows).fill(COVER.open);
    await pool(coverPieces(g, d), conc, async ({ r0, c0, rows, cols }) => {
      const minE = g.e0 - g.cell / 2 + c0 * g.cell;
      const maxN = g.n0 + g.cell / 2 - r0 * g.cell;
      const url =
        `${WMS_URL}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ch.swisstopo.vec25-primaerflaechen&STYLES=` +
        `&CRS=EPSG:2056&BBOX=${minE},${maxN - rows * g.cell},${minE + cols * g.cell},${maxN}` +
        `&WIDTH=${cols}&HEIGHT=${rows}&FORMAT=image/png`;
      const res = await fetchRetry(fetcher, url, {}, { ...(signal ? { signal } : {}), retryDelayMs });
      const png = await decodePng(new Uint8Array(await res.arrayBuffer()));
      if (png.width !== cols || png.height !== rows) throw new Error('WMS size mismatch');
      const px = png.rgba;
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const s = (r * cols + c) * 4;
          let best: number = COVER.open;
          if (px[s + 3]! >= 128) {
            let bd = Infinity;
            for (const [[pr, pg, pb], cls] of PALETTE) {
              const dd = (px[s]! - pr) ** 2 + (px[s + 1]! - pg) ** 2 + (px[s + 2]! - pb) ** 2;
              if (dd < bd) {
                bd = dd;
                best = cls;
              }
            }
          }
          out[(r0 + r) * g.cols + c0 + c] = best;
        }
      tick();
    });
    return out;
  };

  const hFar = await heightGrid(far);
  phase = 'near';
  const hNear = await heightGrid(
    near,
    (e, n) => dist.at(e, n) > NEAR_MASK_M,
    (e, n) => bilinear(hFar, far, e, n),
  );
  phase = 'cover';
  const cNear = await coverGrid(coverNear, dist);
  const cFar = await coverGrid(coverFar, null);

  // Buildings, single trees, town signs (vector tiles).
  phase = 'features';
  const buildings: RawBuilding[] = [];
  const trees: En[] = [];
  const settlements: Settlement[] = [];
  const places: Place[] = [];
  if (plan.tiles.length) {
    const exact = new TrackIndex(track);
    const coarse = (e: number, n: number) => dist.at(e, n);
    await pool(plan.tiles, conc, async ([x, y]) => {
      const res = await fetchRetry(
        fetcher,
        tileUrl(x, y),
        {},
        { ...(signal ? { signal } : {}), retryDelayMs, missingOk: true },
      );
      if (res) {
        const f = tileFeatures(
          await gunzipIfNeeded(new Uint8Array(await res.arrayBuffer())),
          x,
          y,
          coarse,
          (e, n) => exact.dist(e, n),
        );
        buildings.push(...f.buildings);
        trees.push(...f.trees);
        settlements.push(...f.settlements);
        places.push(...f.places);
      }
      tick();
    });
    // Deterministic order (the pool finishes tiles in any order).
    buildings.sort((a, b) => a.pts[0]!.n - b.pts[0]!.n || a.pts[0]!.e - b.pts[0]!.e);
    trees.sort((a, b) => a.n - b.n || a.e - b.e);
  }
  const towns = plan.tiles.length ? townSigns(track, settlements, places) : [];

  phase = 'pack';
  opts.onProgress?.(0.99, 'pack');
  const file = await packTerrain({
    routeId: opts.routeId,
    near,
    far,
    coverNear,
    coverFar,
    hNear,
    hFar,
    cNear,
    cFar,
    detail: plan.detail,
    features: DETAIL[plan.detail].features ? { buildings, trees } : null,
    towns,
    landmarks: opts.landmarks ?? [],
    trackLengthM: trackLength(track),
  });
  opts.onProgress?.(1, 'pack');
  return file;
}

function trackLength(track: TrackPoint[]): number {
  let L = 0;
  for (let i = 1; i < track.length; i++)
    L += Math.hypot(track[i]!.e - track[i - 1]!.e, track[i]!.n - track[i - 1]!.n);
  return L;
}

async function gunzipIfNeeded(buf: Uint8Array): Promise<Uint8Array> {
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return buf;
  const stream = new Blob([buf as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Bilinear value of a height grid (clamped to its extent). */
function bilinear(h: Float32Array, g: GridSpec, e: number, n: number): number {
  const x = Math.max(0, Math.min(g.cols - 1.001, (e - g.e0) / g.cell));
  const y = Math.max(0, Math.min(g.rows - 1.001, (g.n0 - n) / g.cell));
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const k = j * g.cols + i;
  const a = h[k]!;
  const b = h[k + 1]!;
  const c = h[k + g.cols]!;
  const d = h[k + g.cols + 1]!;
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

// ---------- encoding (format: see world/terrain/data.ts) ----------

function encodeHeights(h: Float32Array, g: GridSpec): { bytes: Uint8Array; first: number } {
  const dm = new Int32Array(h.length);
  for (let k = 0; k < h.length; k++) dm[k] = Math.round(h[k]! * 10);
  const out = new Int16Array(dm.length);
  for (let r = 0; r < g.rows; r++)
    for (let c = 0; c < g.cols; c++) {
      const k = r * g.cols + c;
      const ref = c > 0 ? dm[k - 1]! : r > 0 ? dm[k - g.cols]! : dm[0]!;
      out[k] = Math.max(-32768, Math.min(32767, dm[k]! - ref));
    }
  return { bytes: new Uint8Array(out.buffer), first: dm[0]! };
}

function encodeRle(u8: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let k = 0; k < u8.length;) {
    const v = u8[k]!;
    let n = 1;
    while (k + n < u8.length && u8[k + n] === v && n < 255) n++;
    out.push(v, n);
    k += n;
  }
  return new Uint8Array(out);
}

/** Buildings → Int32 (dm, x = E − e0, y = n0 − N): [count, then per building n, h, minH, kind, x0, y0, Δx, Δy…]. */
function encodeBuildings(list: RawBuilding[], e0: number, n0: number): Uint8Array {
  const out: number[] = [list.length];
  for (const b of list) {
    out.push(b.pts.length, Math.round(b.h * 10), Math.round(b.minH * 10), b.kind);
    let px = 0;
    let py = 0;
    b.pts.forEach((p, i) => {
      const x = Math.round((p.e - e0) * 10);
      const y = Math.round((n0 - p.n) * 10);
      out.push(i ? x - px : x, i ? y - py : y);
      px = x;
      py = y;
    });
  }
  return new Uint8Array(new Int32Array(out).buffer);
}

/** Trees → Int32 (dm, same frame): [count, x0, y0, Δx, Δy…]. */
function encodeTrees(list: En[], e0: number, n0: number): Uint8Array {
  const out: number[] = [list.length];
  let px = 0;
  let py = 0;
  list.forEach((p, i) => {
    const x = Math.round((p.e - e0) * 10);
    const y = Math.round((n0 - p.n) * 10);
    out.push(i ? x - px : x, i ? y - py : y);
    px = x;
    py = y;
  });
  return new Uint8Array(new Int32Array(out).buffer);
}

export async function packTerrain(p: {
  routeId: string;
  near: GridSpec;
  far: GridSpec;
  coverNear: GridSpec;
  coverFar: GridSpec;
  hNear: Float32Array;
  hFar: Float32Array;
  cNear: Uint8Array;
  cFar: Uint8Array;
  detail?: TerrainDetail;
  /** Buildings and single trees ('high'), or null. */
  features?: { buildings: RawBuilding[]; trees: En[] } | null;
  towns?: TownSign[];
  landmarks?: Landmark[];
  trackLengthM?: number;
}): Promise<Uint8Array> {
  const sections: Uint8Array[] = [];
  const grids: Record<string, unknown>[] = [];
  let offset = 0;
  const push = (bytes: Uint8Array) => {
    const at = offset;
    sections.push(bytes);
    offset += bytes.length;
    const pad = (4 - (offset % 4)) % 4;
    if (pad) {
      sections.push(new Uint8Array(pad));
      offset += pad;
    }
    return at;
  };
  const add = (
    name: string,
    kind: string,
    g: GridSpec,
    bytes: Uint8Array,
    extra: Record<string, unknown>,
  ) => {
    grids.push({ name, kind, ...g, byteOffset: push(bytes), byteLength: bytes.length, ...extra });
  };
  const eNear = encodeHeights(p.hNear, p.near);
  const eFar = encodeHeights(p.hFar, p.far);
  add('near', 'height', p.near, eNear.bytes, { encoding: 'delta-i16-dm', first: eNear.first });
  add('far', 'height', p.far, eFar.bytes, { encoding: 'delta-i16-dm', first: eFar.first });
  add('coverNear', 'cover', p.coverNear, encodeRle(p.cNear), { encoding: 'rle-u8' });
  add('coverFar', 'cover', p.coverFar, encodeRle(p.cFar), { encoding: 'rle-u8' });
  const extras: Record<string, unknown>[] = [];
  if (p.features) {
    // Building and tree coordinates are decimetres relative to the near grid's top-left sample.
    const frame = { e0: p.near.e0, n0: p.near.n0 };
    const b = encodeBuildings(p.features.buildings, p.near.e0, p.near.n0);
    extras.push({
      name: 'buildings',
      encoding: 'i32-dm',
      ...frame,
      byteOffset: push(b),
      byteLength: b.length,
    });
    const t = encodeTrees(p.features.trees, p.near.e0, p.near.n0);
    extras.push({ name: 'trees', encoding: 'i32-dm', ...frame, byteOffset: push(t), byteLength: t.length });
  }
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const header = new TextEncoder().encode(
    JSON.stringify({
      format: 'velostube-terrain',
      version: 1,
      routeId: p.routeId,
      detail: p.detail ?? 'standard',
      classes: COVER,
      grids,
      ...(extras.length ? { extras } : {}),
      landmarks: p.landmarks ?? [],
      ...(p.towns?.length
        ? {
            towns: p.towns.map((t) => ({ name: t.name, kind: t.kind, e: r1(t.e), n: r1(t.n), d: r1(t.d) })),
          }
        : {}),
      ...(p.trackLengthM ? { trackLengthM: r1(p.trackLengthM) } : {}),
      source: p.features
        ? '© swisstopo (swissALTI3D via profile service, VECTOR25 primary surfaces, swissTLM3D via base-map vector tiles)'
        : '© swisstopo (swissALTI3D via profile service, VECTOR25 primary surfaces)',
    }),
  );
  const pad = (4 - ((4 + header.length) % 4)) % 4;
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, header.length + pad, true);
  const parts: BlobPart[] = [len, header, new Uint8Array(pad).fill(32), ...sections] as BlobPart[];
  const stream = new Blob(parts).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
