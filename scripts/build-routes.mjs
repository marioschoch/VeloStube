#!/usr/bin/env node
/**
 * Builds the built-in routes from the GPX files in /GPX (run once per new GPX; output is committed):
 *
 *   node scripts/build-routes.mjs                         # all GPX files listed in ROUTES below
 *   node scripts/build-routes.mjs chasseral               # one of them
 *   node scripts/build-routes.mjs chasseral --route-only  # new track, keep the terrain file (must still cover it)
 *
 * For each route it writes to app/src/routes/builtin/:
 *   <slug>.route.json   — the GPX track densified to ≤ 10 m with swisstopo elevations (swissALTI3D via the
 *                         profile service), plus named waypoints and landmarks;
 *   <slug>.terrain.bin  — deflate-compressed terrain for the 3D world: an elevation grid around the route
 *                         (20 m), a grid for the far landscape (100 m), and land cover (forest, open forest,
 *                         settlement, water, rock) from swisstopo VECTOR25 (10 m / 100 m);
 * and regenerates index.ts. Data: © swisstopo (free geodata, attribution required — shown on every map).
 *
 * A route can ask for `detail: 'high'` (see DETAIL): finer grids (10 m / 50 m, land cover 5 m) plus real
 * buildings (swissTLM3D footprints with heights) and single trees from the swisstopo base-map vector tiles.
 * This is opt-in per route; the default stays 'standard'.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, gunzipSync, inflateRawSync } from 'node:zlib';
import { decodePng } from './lib/png.mjs';
import { decodeTile } from './lib/mvt.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/src/routes/builtin');
const PROFILE = 'https://api3.geo.admin.ch/rest/services/profile.json';
const WMS = 'https://wms.geo.admin.ch/';
const VECTOR_TILES = 'https://vectortiles{s}.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/{z}/{x}/{y}.pbf';

/**
 * Built-in routes, in the order the app lists them (the first one is the default route).
 * `waypoints.at`: 'start' | 'end' | 'highest' | [lat, lon] (snapped to the closest track point).
 */
const ROUTES = [
  {
    slug: 'zugersee',
    id: 'builtin-zugersee',
    // Loop around the lake, clockwise from Zug: east shore to Arth, back along the west shore via Cham.
    gpx: 'GPX/Zugersee.gpx',
    name: 'Rund um den Zugersee',
    waypoints: [
      { name: 'Zug', at: 'start' },
      { name: 'Walchwil', at: [47.1003, 8.516] },
      { name: 'Arth', at: [47.064, 8.524] },
      { name: 'Immensee', at: [47.0947, 8.4645] },
      { name: 'Risch', at: [47.134, 8.466] },
      { name: 'Cham', at: [47.1817, 8.463] },
    ],
    // One-off: a more detailed world than the standard one (finer terrain, buildings, single trees).
    detail: 'high',
  },
  {
    slug: 'chasseral',
    id: 'builtin-chasseral',
    // Out-and-back: up from Nods to the summit and back down the same road (U-turn at the top).
    gpx: 'GPX/nods-chasseral-nods.gpx',
    name: 'Nods – Chasseral – Nods',
    waypoints: [
      { name: 'Nods', at: 'start' },
      { name: 'Chasseral', at: 'highest' },
    ],
    // Swisscom transmitter next to the summit (swisstopo gazetteer "Hauptgipfel Chasseral").
    landmarks: [{ kind: 'antenna', name: 'Sendeturm Chasseral', e: 2571227, n: 1220302 }],
  },
];

const NEAR_MARGIN_M = 1600;
const FAR_MARGIN_M = 12000;
/** Near grid on the 400 m terrain-tile lines, far grid on the 4 km far-block lines (4000 = 10 × 400). */
const NEAR_ALIGN = 400;
const FAR_ALIGN = 4000;

/**
 * Detail profiles. 'standard' is what every route gets; 'high' is opt-in per route.
 * - nearCell / farCell: elevation grid spacing (m); nearCoverCell / farCoverCell: land cover (m).
 * - nearMaskM: near-grid points further than this from the track are not fetched (filled from the far grid);
 *   the app loads 400 m tiles up to ~1.9 km from the rider, so anything beyond ~2.3 km is never seen up close.
 * - features: buildings within buildingRadiusM and single trees within treeRadiusM of the track.
 */
const DETAIL = {
  standard: {
    nearCell: 20,
    farCell: 100,
    nearCoverCell: 10,
    farCoverCell: 100,
    nearMaskM: 0,
    features: false,
  },
  high: {
    nearCell: 10,
    farCell: 50,
    nearCoverCell: 5,
    farCoverCell: 50,
    nearMaskM: 2300,
    features: true,
    buildingRadiusM: 1300,
    treeRadiusM: 900,
  },
};
/** Buildings and trees keep this clearance (m) from the track centreline (road half-width 2.5 m + margin). */
const BUILDING_ROAD_CLEAR = 4.5;
const TREE_ROAD_CLEAR = 5;
const VT_ZOOM = 14;
/** Building classes of the base map that are not free-standing buildings. */
const SKIP_BUILDING_CLASSES = new Set(['underground', 'roof', 'construction']);
const BUILDING_KIND = { generic: 0, worship: 1, tower: 2, highRise: 3, greenhouse: 4 };

// ---------- projection (swisstopo approximate formulas, ~1 m; enough for sampling) ----------
function wgs84ToLv95(lat, lon) {
  const p = (lat * 3600 - 169028.66) / 10000;
  const l = (lon * 3600 - 26782.5) / 10000;
  const e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l ** 3;
  const n =
    1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p ** 3;
  return { e, n };
}

function lv95ToWgs84(e, n) {
  const y = (e - 2600000) / 1e6;
  const x = (n - 1200000) / 1e6;
  const lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3;
  const lat =
    16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.014 * x ** 3;
  return { lat: (lat * 100) / 36, lon: (lon * 100) / 36 };
}

// ---------- HTTP with retries (+ a local cache so re-runs don't hit swisstopo again) ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CACHE = join(ROOT, 'node_modules/.cache/build-routes');
async function fetchRetry(url, init, tries = 6) {
  mkdirSync(CACHE, { recursive: true });
  const key = createHash('sha256')
    .update(url + (init?.body ?? ''))
    .digest('hex')
    .slice(0, 32);
  const file = join(CACHE, key);
  if (existsSync(file)) return new Response(readFileSync(file));
  const res = await fetchLive(url, init, tries);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(file, buf);
  return new Response(buf);
}
async function fetchLive(url, init, tries) {
  let wait = 800;
  for (let k = 0; ; k++) {
    try {
      const res = await fetch(url, init);
      if (res.ok) return res;
      if (k >= tries || (res.status < 500 && res.status !== 429))
        throw new Error(`HTTP ${res.status} ${url}`);
    } catch (err) {
      if (k >= tries) throw err;
    }
    await sleep(wait);
    wait *= 2;
  }
}

/** Heights along a polyline whose consecutive vertices are given; returns one value per vertex. */
async function profileHeights(coords) {
  const out = new Float64Array(coords.length).fill(NaN);
  const CH = 2000;
  for (let s = 0; s < coords.length; s += CH - 1) {
    const part = coords.slice(s, Math.min(coords.length, s + CH));
    if (part.length < 2) {
      out[s] = out[s - 1];
      break;
    }
    const res = await fetchRetry(`${PROFILE}?sr=2056&distinct_points=true&nb_points=${part.length}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'LineString',
        coordinates: part.map(([e, n]) => [+e.toFixed(2), +n.toFixed(2)]),
      }),
    });
    const prof = await res.json();
    const alt = (p) => p.alts?.COMB ?? p.alts?.DTM2 ?? p.alts?.DTM25 ?? NaN;
    // map by distance along the line
    let acc = 0;
    let j = 0;
    for (let i = 0; i < part.length; i++) {
      if (i > 0) acc += Math.hypot(part[i][0] - part[i - 1][0], part[i][1] - part[i - 1][1]);
      while (j < prof.length - 2 && prof[j + 1].dist < acc) j++;
      const a = prof[j];
      const b = prof[j + 1] ?? a;
      const span = b.dist - a.dist;
      const t = span > 0 ? Math.max(0, Math.min(1, (acc - a.dist) / span)) : 0;
      const ha = alt(a);
      const hb = alt(b);
      out[s + i] =
        Number.isFinite(ha) && Number.isFinite(hb) ? ha + (hb - ha) * t : Number.isFinite(ha) ? ha : hb;
    }
    if (s + CH < coords.length) await sleep(120);
  }
  return out;
}

async function pool(items, n, fn) {
  let next = 0;
  let done = 0;
  const workers = Array.from({ length: n }, async () => {
    while (next < items.length) {
      const k = next++;
      await fn(items[k], k);
      done++;
      if (done % 10 === 0 || done === items.length)
        process.stdout.write(`\r    ${done}/${items.length} requests`);
    }
  });
  await Promise.all(workers);
  process.stdout.write('\n');
}

/**
 * Elevation grid: sample (i, j) at E = e0 + i·cell, N = n0 − j·cell. Rows are fetched as zig-zag polylines.
 * With `skip`/`fill`, points where skip(e, n) is true are not fetched but taken from fill(e, n).
 */
async function heightGrid(g, { skip = null, fill = null } = {}) {
  const h = new Float64Array(g.cols * g.rows).fill(NaN);
  const want = [];
  for (let r = 0; r < g.rows; r++) {
    const flip = r % 2 === 1;
    for (let c = 0; c < g.cols; c++) {
      const cc = flip ? g.cols - 1 - c : c;
      const e = g.e0 + cc * g.cell;
      const n = g.n0 - r * g.cell;
      if (skip?.(e, n)) h[r * g.cols + cc] = fill(e, n);
      else want.push([e, n, r * g.cols + cc]);
    }
  }
  if (want.length < h.length)
    console.log(`    ${h.length - want.length} points beyond the mask, from the far grid`);
  const batches = [];
  for (let s = 0; s < want.length; s += 1990) batches.push(want.slice(s, s + 1990));
  await pool(batches, 3, async (batch) => {
    const v = await profileHeights(batch.map(([e, n]) => [e, n]));
    batch.forEach(([, , k], i) => (h[k] = v[i]));
  });
  // Outside Switzerland the service has no data: fill holes from the nearest valid value in the row/column.
  let missing = 0;
  for (let pass = 0; pass < 4; pass++) {
    for (let k = 0; k < h.length; k++) {
      if (Number.isFinite(h[k])) continue;
      const r = Math.floor(k / g.cols);
      const c = k % g.cols;
      const nb = [k - 1, k + 1, k - g.cols, k + g.cols].filter(
        (q) => q >= 0 && q < h.length && Math.abs((q % g.cols) - c) <= 1 && Number.isFinite(h[q]),
      );
      if (nb.length) h[k] = nb.reduce((s, q) => s + h[q], 0) / nb.length;
      else if (pass === 3) missing++;
      void r;
    }
  }
  let fallback = Infinity;
  for (const x of h) if (Number.isFinite(x) && x < fallback) fallback = x;
  if (!Number.isFinite(fallback)) fallback = 500;
  for (let k = 0; k < h.length; k++) if (!Number.isFinite(h[k])) h[k] = fallback;
  if (missing) console.log(`    ${missing} grid points without data → ${fallback.toFixed(0)} m`);
  return h;
}

// ---------- land cover from the VECTOR25 primary surfaces (rendered WMS, classified by colour) ----------
export const COVER = { open: 0, forest: 1, openForest: 2, settlement: 3, water: 4, rock: 5 };
const PALETTE = [
  [[255, 247, 235], COVER.open],
  [[208, 255, 208], COVER.forest],
  [[128, 180, 0], COVER.openForest],
  [[255, 190, 190], COVER.settlement],
  [[187, 252, 255], COVER.water],
  [[82, 209, 255], COVER.water],
  [[210, 210, 210], COVER.rock],
];

/** WMS GetMap of the VECTOR25 primary surfaces for a grid, in pieces of at most WMS_MAX px per side. */
const WMS_MAX = 2000;
async function coverRgba(g) {
  const rgba = new Uint8Array(g.cols * g.rows * 4);
  for (let r0 = 0; r0 < g.rows; r0 += WMS_MAX)
    for (let c0 = 0; c0 < g.cols; c0 += WMS_MAX) {
      const cols = Math.min(WMS_MAX, g.cols - c0);
      const rows = Math.min(WMS_MAX, g.rows - r0);
      const minE = g.e0 - g.cell / 2 + c0 * g.cell;
      const maxN = g.n0 + g.cell / 2 - r0 * g.cell;
      const maxE = minE + cols * g.cell;
      const minN = maxN - rows * g.cell;
      const url =
        `${WMS}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ch.swisstopo.vec25-primaerflaechen&STYLES=` +
        `&CRS=EPSG:2056&BBOX=${minE},${minN},${maxE},${maxN}&WIDTH=${cols}&HEIGHT=${rows}&FORMAT=image/png`;
      const png = decodePng(Buffer.from(await (await fetchRetry(url)).arrayBuffer()));
      if (png.width !== cols || png.height !== rows) throw new Error('WMS size mismatch');
      for (let r = 0; r < rows; r++)
        rgba.set(png.rgba.subarray(r * cols * 4, (r + 1) * cols * 4), ((r0 + r) * g.cols + c0) * 4);
    }
  return rgba;
}

async function coverGrid(g) {
  const rgba = await coverRgba(g);
  const out = new Uint8Array(g.cols * g.rows);
  const hist = new Array(6).fill(0);
  for (let k = 0; k < out.length; k++) {
    const r = rgba[k * 4];
    const gg = rgba[k * 4 + 1];
    const b = rgba[k * 4 + 2];
    const a = rgba[k * 4 + 3];
    let best = COVER.open;
    let bd = Infinity;
    if (a >= 128) {
      for (const [[pr, pg, pb], cls] of PALETTE) {
        const d = (r - pr) ** 2 + (gg - pg) ** 2 + (b - pb) ** 2;
        if (d < bd) {
          bd = d;
          best = cls;
        }
      }
    }
    out[k] = best;
    hist[best]++;
  }
  console.log(
    `    cover: ${Object.keys(COVER)
      .map((n, i) => `${n} ${((hist[i] / out.length) * 100).toFixed(1)} %`)
      .join(', ')}`,
  );
  return out;
}

// ---------- encoding ----------
function encodeHeights(h, g) {
  const dm = Array.from(h, (x) => Math.round(x * 10));
  const out = new Int16Array(dm.length);
  for (let r = 0; r < g.rows; r++)
    for (let c = 0; c < g.cols; c++) {
      const k = r * g.cols + c;
      const ref = c > 0 ? dm[k - 1] : r > 0 ? dm[k - g.cols] : dm[0];
      out[k] = dm[k] - ref;
    }
  return { bytes: Buffer.from(out.buffer), first: dm[0] };
}

function encodeRle(u8) {
  const out = [];
  for (let k = 0; k < u8.length;) {
    const v = u8[k];
    let n = 1;
    while (k + n < u8.length && u8[k + n] === v && n < 255) n++;
    out.push(v, n);
    k += n;
  }
  return Buffer.from(out);
}

function alignedGrid(minE, minN, maxE, maxN, cell, align) {
  const e0 = Math.floor(minE / align) * align;
  const s0 = Math.floor(minN / align) * align;
  const e1 = Math.ceil(maxE / align) * align;
  const n1 = Math.ceil(maxN / align) * align;
  return { e0, n0: n1, cell, cols: Math.round((e1 - e0) / cell) + 1, rows: Math.round((n1 - s0) / cell) + 1 };
}

/** Bilinear value of a fetched height grid (clamped to its extent). */
function bilinear(h, g, e, n) {
  const x = Math.max(0, Math.min(g.cols - 1.001, (e - g.e0) / g.cell));
  const y = Math.max(0, Math.min(g.rows - 1.001, (g.n0 - n) / g.cell));
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const k = j * g.cols + i;
  const a = h[k];
  const b = h[k + 1];
  const c = h[k + g.cols];
  const d = h[k + g.cols + 1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/**
 * The terrain model has no bridges or underpasses: where the road passes under a railway embankment the
 * profile shows a bump of several metres, on a bridge a dip. Where the GPX carries its own elevation, such
 * short local disagreements (> 2.5 m from the median offset over ±300 m) take the GPX elevation, shifted by
 * that offset. Everywhere else the swisstopo profile stays.
 */
function repairStructures(dense) {
  if (!dense.every((p) => Number.isFinite(p.gpxEle) && Number.isFinite(p.ele))) return 0;
  const diff = dense.map((p) => p.ele - p.gpxEle);
  const W = 30;
  const base = diff.map((_, i) => {
    const w = diff.slice(Math.max(0, i - W), i + W + 1).sort((a, b) => a - b);
    return w[w.length >> 1];
  });
  const bad = diff.map((d, i) => Math.abs(d - base[i]) > 2.5);
  const grow = bad.map((_, i) => bad.slice(Math.max(0, i - 3), i + 4).some(Boolean));
  let count = 0;
  dense.forEach((p, i) => {
    if (!grow[i]) return;
    p.ele = p.gpxEle + base[i];
    count++;
  });
  return count;
}

// ---------- distance to the track ----------

/** Coarse distance field (cell `step` m) from the track over a box; dist(e, n) is accurate to ≈ 0.7·step. */
function trackDistance(dense, minE, minN, maxE, maxN, step = 100) {
  const cols = Math.ceil((maxE - minE) / step) + 1;
  const rows = Math.ceil((maxN - minN) / step) + 1;
  const d = new Float32Array(cols * rows);
  const pts = dense.filter((_, i) => i % 3 === 0 || i === dense.length - 1);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const e = minE + i * step;
      const n = minN + j * step;
      let best = Infinity;
      for (const p of pts) {
        const dd = (p.e - e) ** 2 + (p.n - n) ** 2;
        if (dd < best) best = dd;
      }
      d[j * cols + i] = Math.sqrt(best);
    }
  return (e, n) => {
    const i = Math.round((e - minE) / step);
    const j = Math.round((n - minN) / step);
    if (i < 0 || j < 0 || i >= cols || j >= rows) return Infinity;
    return d[j * cols + i];
  };
}

/** Exact distance from a point to the densified track (points ≤ 10 m apart), via a 50 m spatial hash. */
function trackIndex(dense) {
  const B = 50;
  const map = new Map();
  const key = (i, j) => `${i},${j}`;
  for (let s = 0; s < dense.length - 1; s++) {
    const a = dense[s];
    const b = dense[s + 1];
    for (let i = Math.floor(Math.min(a.e, b.e) / B); i <= Math.floor(Math.max(a.e, b.e) / B); i++)
      for (let j = Math.floor(Math.min(a.n, b.n) / B); j <= Math.floor(Math.max(a.n, b.n) / B); j++) {
        const k = key(i, j);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(s);
      }
  }
  /** Distance (m) from (e, n) to the track, Infinity beyond ~50 m. */
  return (e, n) => {
    let best = Infinity;
    const bi = Math.floor(e / B);
    const bj = Math.floor(n / B);
    for (let i = bi - 1; i <= bi + 1; i++)
      for (let j = bj - 1; j <= bj + 1; j++)
        for (const s of map.get(key(i, j)) ?? []) {
          const a = dense[s];
          const b = dense[s + 1];
          const dx = b.e - a.e;
          const dn = b.n - a.n;
          const t = Math.max(0, Math.min(1, ((e - a.e) * dx + (n - a.n) * dn) / (dx * dx + dn * dn || 1)));
          const d = Math.hypot(e - a.e - dx * t, n - a.n - dn * t);
          if (d < best) best = d;
        }
    return best;
  };
}

// ---------- buildings and single trees (swisstopo base-map vector tiles) ----------

function tileToWgs84(z, x, y) {
  const n = 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { lat, lon };
}

function wgs84ToTile(z, lat, lon) {
  const n = 2 ** z;
  const r = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n,
  };
}

/** Surveyor's area in tile units: > 0 for exterior rings (MVT spec 4.3.4.4). */
function ringArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return a / 2;
}

/** Drop duplicate and nearly collinear vertices (open ring, LV95 metres). */
function simplifyRing(pts, tol = 0.35) {
  let out = pts.filter((p, i) => i === 0 || Math.hypot(p.e - pts[i - 1].e, p.n - pts[i - 1].n) > 0.2);
  if (out.length > 1 && Math.hypot(out[0].e - out.at(-1).e, out[0].n - out.at(-1).n) < 0.2) out.pop();
  for (let changed = true; changed && out.length > 3;) {
    changed = false;
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const a = out[(i + out.length - 1) % out.length];
      const b = out[i];
      const c = out[(i + 1) % out.length];
      const len = Math.hypot(c.e - a.e, c.n - a.n) || 1;
      const off = Math.abs((c.e - a.e) * (a.n - b.n) - (a.e - b.e) * (c.n - a.n)) / len;
      if (off < tol) {
        out.splice(i, 1);
        changed = true;
        i--;
      }
    }
  }
  return out;
}

function pointInRing(pts, e, n) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.n > n !== b.n > n && e < ((b.e - a.e) * (n - a.n)) / (b.n - a.n) + a.e) inside = !inside;
  }
  return inside;
}

/** True if the footprint comes closer than `clear` to the track (vertices, edges sampled every 2 m, inside). */
function footprintNearTrack(pts, dist, clear) {
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b.e - a.e, b.n - a.n);
    const k = Math.max(1, Math.ceil(len / 2));
    for (let s = 0; s < k; s++) {
      const t = s / k;
      if (dist(a.e + (b.e - a.e) * t, a.n + (b.n - a.n) * t) < clear) return true;
    }
  }
  return false;
}

async function vectorFeatures(near, coarseDist, exactDist, detail) {
  const ext = { minE: near.e0, maxE: near.e0 + (near.cols - 1) * near.cell, maxN: near.n0 };
  ext.minN = near.n0 - (near.rows - 1) * near.cell;
  const sw = lv95ToWgs84(ext.minE, ext.minN);
  const ne = lv95ToWgs84(ext.maxE, ext.maxN);
  const t0 = wgs84ToTile(VT_ZOOM, ne.lat, sw.lon);
  const t1 = wgs84ToTile(VT_ZOOM, sw.lat, ne.lon);
  const tiles = [];
  for (let x = Math.floor(t0.x); x <= Math.floor(t1.x); x++)
    for (let y = Math.floor(t0.y); y <= Math.floor(t1.y); y++) {
      // Skip tiles that are nowhere near the track (corners and centre beyond the building radius + 1 km).
      const corners = [
        [x, y],
        [x + 1, y],
        [x, y + 1],
        [x + 1, y + 1],
        [x + 0.5, y + 0.5],
      ].map(([tx, ty]) => {
        const w = tileToWgs84(VT_ZOOM, tx, ty);
        return wgs84ToLv95(w.lat, w.lon);
      });
      if (corners.some((c) => coarseDist(c.e, c.n) < detail.buildingRadiusM + 1000)) tiles.push([x, y]);
    }
  console.log(`  buildings and trees: ${tiles.length} vector tiles (z${VT_ZOOM})`);
  const buildings = [];
  const trees = [];
  let dropped = 0;
  await pool(tiles, 3, async ([x, y]) => {
    const url = VECTOR_TILES.replace('{s}', String((x + y) % 5))
      .replace('{z}', VT_ZOOM)
      .replace('{x}', x)
      .replace('{y}', y);
    let buf = Buffer.from(await (await fetchRetry(url)).arrayBuffer());
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
    const layers = decodeTile(buf, ['building', 'landcover_pt']);
    const toLv95 = (px, py, extent) => {
      const w = tileToWgs84(VT_ZOOM, x + px / extent, y + py / extent);
      return wgs84ToLv95(w.lat, w.lon);
    };
    const bl = layers.building;
    for (const f of bl?.features ?? []) {
      if (f.type !== 3 || SKIP_BUILDING_CLASSES.has(f.props.class)) continue;
      const h = Number(f.props.render_height ?? 8);
      const minH = Number(f.props.render_min_height ?? 0);
      if (!(h - minH >= 2)) continue;
      for (const ring of f.geometry) {
        if (ring.length < 4 || ringArea(ring) <= 0) continue; // exterior rings only
        // Tiles overlap by a buffer: a building belongs to the tile that holds its centroid.
        let cx = 0;
        let cy = 0;
        for (let i = 0; i < ring.length - 1; i++) {
          cx += ring[i][0];
          cy += ring[i][1];
        }
        cx /= ring.length - 1;
        cy /= ring.length - 1;
        if (cx < 0 || cy < 0 || cx >= bl.extent || cy >= bl.extent) continue;
        const pts = simplifyRing(ring.slice(0, -1).map(([px, py]) => toLv95(px, py, bl.extent)));
        if (pts.length < 3) continue;
        const c = toLv95(cx, cy, bl.extent);
        if (coarseDist(c.e, c.n) > detail.buildingRadiusM) continue;
        let area = 0;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % pts.length];
          area += a.e * b.n - b.e * a.n;
        }
        if (Math.abs(area / 2) < 6) continue;
        if (pointInRing(pts, c.e, c.n) && exactDist(c.e, c.n) < BUILDING_ROAD_CLEAR) {
          dropped++;
          continue;
        }
        if (footprintNearTrack(pts, exactDist, BUILDING_ROAD_CLEAR)) {
          dropped++;
          continue;
        }
        const cls = f.props.class;
        const kind =
          cls === 'place_of_worship'
            ? BUILDING_KIND.worship
            : cls === 'tower'
              ? BUILDING_KIND.tower
              : cls === 'skyscraper'
                ? BUILDING_KIND.highRise
                : cls === 'greenhouse'
                  ? BUILDING_KIND.greenhouse
                  : BUILDING_KIND.generic;
        buildings.push({ pts, h, minH, kind });
      }
    }
    const tl = layers.landcover_pt;
    for (const f of tl?.features ?? []) {
      if (f.type !== 1 || f.props.class !== 'tree') continue;
      for (const [[px, py]] of f.geometry) {
        if (px < 0 || py < 0 || px >= tl.extent || py >= tl.extent) continue;
        const p = toLv95(px, py, tl.extent);
        if (coarseDist(p.e, p.n) > detail.treeRadiusM || exactDist(p.e, p.n) < TREE_ROAD_CLEAR) continue;
        trees.push(p);
      }
    }
  });
  // Deterministic order (the pool finishes tiles in any order).
  buildings.sort((a, b) => a.pts[0].n - b.pts[0].n || a.pts[0].e - b.pts[0].e);
  trees.sort((a, b) => a.n - b.n || a.e - b.e);
  console.log(`    ${buildings.length} buildings (${dropped} on the track dropped), ${trees.length} trees`);
  return { buildings, trees };
}

/** Buildings → Int32 (dm, x = E − e0, y = n0 − N): [count, then per building n, h, minH, kind, x0, y0, Δx, Δy…]. */
function encodeBuildings(list, e0, n0) {
  const out = [list.length];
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
  return Buffer.from(new Int32Array(out).buffer);
}

/** Trees → Int32 (dm, same frame): [count, x0, y0, Δx, Δy…]. */
function encodeTrees(list, e0, n0) {
  const out = [list.length];
  let px = 0;
  let py = 0;
  list.forEach((p, i) => {
    const x = Math.round((p.e - e0) * 10);
    const y = Math.round((n0 - p.n) * 10);
    out.push(i ? x - px : x, i ? y - py : y);
    px = x;
    py = y;
  });
  return Buffer.from(new Int32Array(out).buffer);
}

/** Header of an existing terrain file (grids, landmarks). */
function readTerrainHeader(file) {
  const raw = inflateRawSync(readFileSync(file));
  const len = raw.readUInt32LE(0);
  return JSON.parse(raw.subarray(4, 4 + len).toString('utf8'));
}

function writeRoute(cfg, dense, waypoints) {
  mkdirSync(OUT, { recursive: true });
  const route = {
    id: cfg.id,
    name: cfg.name,
    source: 'swisstopo',
    points: dense.map((p) => [+p.lat.toFixed(6), +p.lon.toFixed(6), +p.ele.toFixed(1)]),
    waypoints,
  };
  writeFileSync(join(OUT, `${cfg.slug}.route.json`), JSON.stringify(route));
}

// ---------- one route ----------
async function build(cfg, { routeOnly = false } = {}) {
  console.log(`\n${cfg.name} (${cfg.gpx})`);
  const xml = readFileSync(join(ROOT, cfg.gpx), 'utf8');
  const raw = [
    ...xml.matchAll(/<(trkpt|rtept)\s+lat="([-\d.]+)"\s+lon="([-\d.]+)"\s*(?:\/>|>([\s\S]*?)<\/\1>)/g),
  ].map((m) => {
    const ele = /<ele>([-\d.]+)<\/ele>/.exec(m[4] ?? '');
    return { lat: +m[2], lon: +m[3], gpxEle: ele ? +ele[1] : NaN };
  });
  if (raw.length < 2) throw new Error('no track points');
  for (const p of raw) Object.assign(p, wgs84ToLv95(p.lat, p.lon));

  // Densify to ≤ 10 m so the runtime resampling interpolates between real swisstopo samples.
  const dense = [];
  for (let i = 0; i < raw.length - 1; i++) {
    const a = raw[i];
    const b = raw[i + 1];
    const len = Math.hypot(b.e - a.e, b.n - a.n);
    if (len < 0.5) continue;
    const n = Math.max(1, Math.ceil(len / 10));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      dense.push({
        lat: a.lat + (b.lat - a.lat) * t,
        lon: a.lon + (b.lon - a.lon) * t,
        e: a.e + (b.e - a.e) * t,
        n: a.n + (b.n - a.n) * t,
        gpxEle: a.gpxEle + (b.gpxEle - a.gpxEle) * t,
      });
    }
  }
  dense.push(raw[raw.length - 1]);
  console.log(`  track: ${raw.length} GPX points → ${dense.length} points (≤ 10 m)`);
  console.log('  route elevation (swisstopo profile)');
  const ele = await profileHeights(dense.map((p) => [p.e, p.n]));
  dense.forEach((p, i) => (p.ele = ele[i]));
  const repaired = repairStructures(dense);
  if (repaired) console.log(`  ${repaired} points on bridges/underpasses taken from the GPX elevation`);

  let hi = 0;
  dense.forEach((p, i) => {
    if (p.ele > dense[hi].ele) hi = i;
  });
  const closest = ([lat, lon]) => {
    const q = wgs84ToLv95(lat, lon);
    let best = dense[0];
    for (const p of dense)
      if (Math.hypot(p.e - q.e, p.n - q.n) < Math.hypot(best.e - q.e, best.n - q.n)) best = p;
    return best;
  };
  const at = (w) =>
    w.at === 'start'
      ? dense[0]
      : w.at === 'end'
        ? dense[dense.length - 1]
        : w.at === 'highest'
          ? dense[hi]
          : closest(w.at);
  const waypoints = cfg.waypoints.map((w) => {
    const p = at(w);
    return { name: w.name, lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) };
  });

  if (routeOnly) {
    // Keep the terrain: it must still cover the new track with the full near margin, landmarks off the road.
    const terrainFile = join(OUT, `${cfg.slug}.terrain.bin`);
    const head = readTerrainHeader(terrainFile);
    if (head.routeId !== cfg.id) throw new Error(`${terrainFile} belongs to ${head.routeId}`);
    const near = head.grids.find((g) => g.name === 'near');
    const minE = near.e0;
    const maxE = near.e0 + (near.cols - 1) * near.cell;
    const maxN = near.n0;
    const minN = near.n0 - (near.rows - 1) * near.cell;
    const outside = dense.filter(
      (p) =>
        p.e - NEAR_MARGIN_M < minE ||
        p.e + NEAR_MARGIN_M > maxE ||
        p.n - NEAR_MARGIN_M < minN ||
        p.n + NEAR_MARGIN_M > maxN,
    ).length;
    if (outside)
      throw new Error(`${outside} track points too close to the terrain edge — rebuild without --route-only`);
    for (const l of head.landmarks ?? []) {
      const dmin = Math.min(...dense.map((p) => Math.hypot(p.e - l.e, p.n - l.n)));
      if (dmin < 35) console.warn(`  ! landmark ${l.name} is ${dmin.toFixed(0)} m from the new track`);
    }
    writeRoute(cfg, dense, waypoints);
    console.log(`  wrote ${cfg.slug}.route.json (${dense.length} points), kept ${cfg.slug}.terrain.bin`);
    return;
  }

  // Keep landmarks off the road (≥ 35 m from any track point).
  const landmarks = (cfg.landmarks ?? []).map((l) => {
    let { e, n } = l;
    for (let k = 0; k < 40; k++) {
      let best = null;
      let bd = Infinity;
      for (const p of dense) {
        const d = Math.hypot(p.e - e, p.n - n);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      if (bd >= 35) break;
      const dx = e - best.e || 1;
      const dy = n - best.n;
      const len = Math.hypot(dx, dy) || 1;
      e += (dx / len) * 5;
      n += (dy / len) * 5;
    }
    return { kind: l.kind, name: l.name, e: Math.round(e), n: Math.round(n) };
  });

  const es = dense.map((p) => p.e);
  const ns = dense.map((p) => p.n);
  const bbox = [Math.min(...es), Math.min(...ns), Math.max(...es), Math.max(...ns)];
  const detail = DETAIL[cfg.detail ?? 'standard'];
  const near = alignedGrid(
    bbox[0] - NEAR_MARGIN_M,
    bbox[1] - NEAR_MARGIN_M,
    bbox[2] + NEAR_MARGIN_M,
    bbox[3] + NEAR_MARGIN_M,
    detail.nearCell,
    NEAR_ALIGN,
  );
  const far = alignedGrid(
    bbox[0] - FAR_MARGIN_M,
    bbox[1] - FAR_MARGIN_M,
    bbox[2] + FAR_MARGIN_M,
    bbox[3] + FAR_MARGIN_M,
    detail.farCell,
    FAR_ALIGN,
  );
  const nearW = (near.cols - 1) * near.cell;
  const nearH = (near.rows - 1) * near.cell;
  const coverNear = {
    e0: near.e0 + detail.nearCoverCell / 2,
    n0: near.n0 - detail.nearCoverCell / 2,
    cell: detail.nearCoverCell,
    cols: nearW / detail.nearCoverCell,
    rows: nearH / detail.nearCoverCell,
  };
  const farW = (far.cols - 1) * far.cell;
  const farH = (far.rows - 1) * far.cell;
  const coverFar = {
    e0: far.e0 + detail.farCoverCell / 2,
    n0: far.n0 - detail.farCoverCell / 2,
    cell: detail.farCoverCell,
    cols: farW / detail.farCoverCell,
    rows: farH / detail.farCoverCell,
  };
  const nearMaxN = near.n0;
  const nearMinN = near.n0 - nearH;
  const coarseDist = trackDistance(dense, near.e0, nearMinN, near.e0 + nearW, nearMaxN);

  console.log(`  far grid ${far.cols}×${far.rows} @ ${far.cell} m`);
  const hFar = await heightGrid(far);
  console.log(`  near grid ${near.cols}×${near.rows} @ ${near.cell} m`);
  const hNear = await heightGrid(
    near,
    detail.nearMaskM
      ? {
          skip: (e, n) => coarseDist(e, n) > detail.nearMaskM,
          fill: (e, n) => bilinear(hFar, far, e, n),
        }
      : {},
  );
  console.log(`  land cover ${coverNear.cols}×${coverNear.rows} @ ${coverNear.cell} m`);
  const cNear = await coverGrid(coverNear);
  console.log(`  land cover ${coverFar.cols}×${coverFar.rows} @ ${coverFar.cell} m`);
  const cFar = await coverGrid(coverFar);
  const features = detail.features ? await vectorFeatures(near, coarseDist, trackIndex(dense), detail) : null;

  const sections = [];
  const grids = [];
  const extras = [];
  let offset = 0;
  const push = (encoded) => {
    const at = offset;
    sections.push(encoded);
    offset += encoded.length;
    const pad = (4 - (offset % 4)) % 4;
    if (pad) {
      sections.push(Buffer.alloc(pad));
      offset += pad;
    }
    return at;
  };
  const add = (name, kind, g, encoded, extra = {}) => {
    grids.push({ name, kind, ...g, byteOffset: push(encoded), byteLength: encoded.length, ...extra });
  };
  const eNear = encodeHeights(hNear, near);
  const eFar = encodeHeights(hFar, far);
  add('near', 'height', near, eNear.bytes, { encoding: 'delta-i16-dm', first: eNear.first });
  add('far', 'height', far, eFar.bytes, { encoding: 'delta-i16-dm', first: eFar.first });
  add('coverNear', 'cover', coverNear, encodeRle(cNear), { encoding: 'rle-u8' });
  add('coverFar', 'cover', coverFar, encodeRle(cFar), { encoding: 'rle-u8' });
  if (features) {
    // Building and tree coordinates are decimetres relative to the near grid's top-left sample.
    const frame = { e0: near.e0, n0: near.n0 };
    const b = encodeBuildings(features.buildings, near.e0, near.n0);
    extras.push({
      name: 'buildings',
      encoding: 'i32-dm',
      ...frame,
      byteOffset: push(b),
      byteLength: b.length,
    });
    const t = encodeTrees(features.trees, near.e0, near.n0);
    extras.push({ name: 'trees', encoding: 'i32-dm', ...frame, byteOffset: push(t), byteLength: t.length });
  }
  const header = Buffer.from(
    JSON.stringify({
      format: 'velostube-terrain',
      version: 1,
      routeId: cfg.id,
      detail: cfg.detail ?? 'standard',
      classes: COVER,
      grids,
      ...(extras.length ? { extras } : {}),
      landmarks,
      source: features
        ? '© swisstopo (swissALTI3D via profile service, VECTOR25 primary surfaces, swissTLM3D via base-map vector tiles)'
        : '© swisstopo (swissALTI3D via profile service, VECTOR25 primary surfaces)',
    }),
  );
  const pad = (4 - ((4 + header.length) % 4)) % 4;
  const len = Buffer.alloc(4);
  len.writeUInt32LE(header.length + pad);
  const file = deflateRawSync(Buffer.concat([len, header, Buffer.alloc(pad, 32), ...sections]), { level: 9 });

  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${cfg.slug}.terrain.bin`), file);
  writeRoute(cfg, dense, waypoints);
  console.log(
    `  wrote ${cfg.slug}.route.json (${dense.length} points) and ${cfg.slug}.terrain.bin (${(file.length / 1024).toFixed(0)} KB)`,
  );
}

function writeIndex() {
  const lines = [
    '// Generated by scripts/build-routes.mjs — do not edit by hand.',
    "import type { BuiltinRouteData, BuiltinRouteDef } from './types';",
    ...ROUTES.map((r) => `import ${camel(r.slug)}Terrain from './${r.slug}.terrain.bin?url';`),
    '',
    'export const BUILTIN_ROUTES: BuiltinRouteDef[] = [',
    ...ROUTES.flatMap((r) => [
      '  {',
      `    id: '${r.id}',`,
      `    name: '${r.name.replace(/'/g, "\\'")}',`,
      `    load: () => import('./${r.slug}.route.json').then((m) => m.default as BuiltinRouteData),`,
      `    terrainUrl: ${camel(r.slug)}Terrain,`,
      '  },',
    ]),
    '];',
    '',
  ];
  writeFileSync(join(OUT, 'index.ts'), lines.join('\n'));
}

function camel(s) {
  return s.replace(/-(\w)/g, (_, c) => c.toUpperCase());
}

const args = process.argv.slice(2);
const routeOnly = args.includes('--route-only');
const only = args.find((a) => !a.startsWith('--'));
for (const cfg of ROUTES) if (!only || cfg.slug === only) await build(cfg, { routeOnly });
writeIndex();
console.log('\nDone. Data © swisstopo.');
