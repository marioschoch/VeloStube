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
 *   <slug>.terrain.bin  — deflate-compressed terrain for the 3D world: a 20 m elevation grid around the route,
 *                         a 100 m grid for the far landscape, and land cover (forest, open forest, settlement,
 *                         water, rock) from swisstopo VECTOR25 at 10 m / 100 m;
 * and regenerates index.ts. Data: © swisstopo (free geodata, attribution required — shown on every map).
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { decodePng } from './lib/png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/src/routes/builtin');
const PROFILE = 'https://api3.geo.admin.ch/rest/services/profile.json';
const WMS = 'https://wms.geo.admin.ch/';

/** Built-in routes. `waypoints.at`: 'start' | 'end' | 'highest' | [lat, lon]. */
const ROUTES = [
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
const NEAR_CELL = 20;
const FAR_CELL = 100;
const NEAR_COVER_CELL = 10;
/** Near grid on the 400 m terrain-tile lines, far grid on the 4 km far-block lines (4000 = 10 × 400). */
const NEAR_ALIGN = 400;
const FAR_ALIGN = 4000;

// ---------- projection (swisstopo approximate formulas, ~1 m; enough for sampling) ----------
function wgs84ToLv95(lat, lon) {
  const p = (lat * 3600 - 169028.66) / 10000;
  const l = (lon * 3600 - 26782.5) / 10000;
  const e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l ** 3;
  const n =
    1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p ** 3;
  return { e, n };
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

/** Elevation grid: sample (i, j) at E = e0 + i·cell, N = n0 − j·cell. Rows are fetched as zig-zag polylines. */
async function heightGrid(g) {
  const h = new Float64Array(g.cols * g.rows).fill(NaN);
  const rowsPerReq = Math.max(1, Math.floor(1990 / g.cols));
  const batches = [];
  for (let r = 0; r < g.rows; r += rowsPerReq) batches.push([r, Math.min(g.rows, r + rowsPerReq)]);
  await pool(batches, 3, async ([r0, r1]) => {
    const coords = [];
    const idx = [];
    for (let r = r0; r < r1; r++) {
      const flip = (r - r0) % 2 === 1;
      for (let c = 0; c < g.cols; c++) {
        const cc = flip ? g.cols - 1 - c : c;
        coords.push([g.e0 + cc * g.cell, g.n0 - r * g.cell]);
        idx.push(r * g.cols + cc);
      }
    }
    const v = await profileHeights(coords);
    idx.forEach((k, i) => (h[k] = v[i]));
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

async function coverGrid(g) {
  const minE = g.e0 - g.cell / 2;
  const maxN = g.n0 + g.cell / 2;
  const maxE = minE + g.cols * g.cell;
  const minN = maxN - g.rows * g.cell;
  const url =
    `${WMS}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ch.swisstopo.vec25-primaerflaechen&STYLES=` +
    `&CRS=EPSG:2056&BBOX=${minE},${minN},${maxE},${maxN}&WIDTH=${g.cols}&HEIGHT=${g.rows}&FORMAT=image/png`;
  const png = decodePng(Buffer.from(await (await fetchRetry(url)).arrayBuffer()));
  if (png.width !== g.cols || png.height !== g.rows) throw new Error('WMS size mismatch');
  const out = new Uint8Array(g.cols * g.rows);
  const hist = new Array(6).fill(0);
  for (let k = 0; k < out.length; k++) {
    const r = png.rgba[k * 4];
    const gg = png.rgba[k * 4 + 1];
    const b = png.rgba[k * 4 + 2];
    const a = png.rgba[k * 4 + 3];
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
  const raw = [...xml.matchAll(/<(?:trkpt|rtept)\s+lat="([-\d.]+)"\s+lon="([-\d.]+)"/g)].map((m) => ({
    lat: +m[1],
    lon: +m[2],
  }));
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
      });
    }
  }
  dense.push(raw[raw.length - 1]);
  console.log(`  track: ${raw.length} GPX points → ${dense.length} points (≤ 10 m)`);
  console.log('  route elevation (swisstopo profile)');
  const ele = await profileHeights(dense.map((p) => [p.e, p.n]));
  dense.forEach((p, i) => (p.ele = ele[i]));

  let hi = 0;
  dense.forEach((p, i) => {
    if (p.ele > dense[hi].ele) hi = i;
  });
  const at = (w) =>
    w.at === 'start'
      ? dense[0]
      : w.at === 'end'
        ? dense[dense.length - 1]
        : w.at === 'highest'
          ? dense[hi]
          : { lat: w.at[0], lon: w.at[1] };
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
  const near = alignedGrid(
    bbox[0] - NEAR_MARGIN_M,
    bbox[1] - NEAR_MARGIN_M,
    bbox[2] + NEAR_MARGIN_M,
    bbox[3] + NEAR_MARGIN_M,
    NEAR_CELL,
    NEAR_ALIGN,
  );
  const far = alignedGrid(
    bbox[0] - FAR_MARGIN_M,
    bbox[1] - FAR_MARGIN_M,
    bbox[2] + FAR_MARGIN_M,
    bbox[3] + FAR_MARGIN_M,
    FAR_CELL,
    FAR_ALIGN,
  );
  const nearW = (near.cols - 1) * near.cell;
  const nearH = (near.rows - 1) * near.cell;
  const coverNear = {
    e0: near.e0 + NEAR_COVER_CELL / 2,
    n0: near.n0 - NEAR_COVER_CELL / 2,
    cell: NEAR_COVER_CELL,
    cols: nearW / NEAR_COVER_CELL,
    rows: nearH / NEAR_COVER_CELL,
  };
  const farW = (far.cols - 1) * far.cell;
  const farH = (far.rows - 1) * far.cell;
  const coverFar = {
    e0: far.e0 + FAR_CELL / 2,
    n0: far.n0 - FAR_CELL / 2,
    cell: FAR_CELL,
    cols: farW / FAR_CELL,
    rows: farH / FAR_CELL,
  };

  console.log(`  near grid ${near.cols}×${near.rows} @ ${near.cell} m`);
  const hNear = await heightGrid(near);
  console.log(`  far grid ${far.cols}×${far.rows} @ ${far.cell} m`);
  const hFar = await heightGrid(far);
  console.log(`  land cover ${coverNear.cols}×${coverNear.rows} @ ${coverNear.cell} m`);
  const cNear = await coverGrid(coverNear);
  console.log(`  land cover ${coverFar.cols}×${coverFar.rows} @ ${coverFar.cell} m`);
  const cFar = await coverGrid(coverFar);

  const sections = [];
  const grids = [];
  let offset = 0;
  const add = (name, kind, g, encoded, extra = {}) => {
    grids.push({ name, kind, ...g, byteOffset: offset, byteLength: encoded.length, ...extra });
    sections.push(encoded);
    offset += encoded.length;
    const pad = (4 - (offset % 4)) % 4;
    if (pad) {
      sections.push(Buffer.alloc(pad));
      offset += pad;
    }
  };
  const eNear = encodeHeights(hNear, near);
  const eFar = encodeHeights(hFar, far);
  add('near', 'height', near, eNear.bytes, { encoding: 'delta-i16-dm', first: eNear.first });
  add('far', 'height', far, eFar.bytes, { encoding: 'delta-i16-dm', first: eFar.first });
  add('coverNear', 'cover', coverNear, encodeRle(cNear), { encoding: 'rle-u8' });
  add('coverFar', 'cover', coverFar, encodeRle(cFar), { encoding: 'rle-u8' });
  const header = Buffer.from(
    JSON.stringify({
      format: 'velostube-terrain',
      version: 1,
      routeId: cfg.id,
      classes: COVER,
      grids,
      landmarks,
      source: '© swisstopo (swissALTI3D via profile service, VECTOR25 primary surfaces)',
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
