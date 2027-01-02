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
 *                         profile service), plus named waypoints;
 *   <slug>.terrain.bin  — the terrain for the 3D world, built by the same code the browser uses for imported
 *                         routes (app/src/routes/terrain/build.ts, loaded through Vite), detail 'high':
 *                         elevation grids (10 m near the route, 50 m far), land cover from VECTOR25 (5 m / 50 m),
 *                         real buildings, single trees and town signs from the swisstopo base-map vector tiles,
 *                         plus the route's landmarks;
 * and regenerates index.ts. Data: © swisstopo (free geodata, attribution required — shown on every map).
 * Responses are cached in node_modules/.cache/build-routes, so re-runs don't hit swisstopo again.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'app/src/routes/builtin');
const PROFILE = 'https://api3.geo.admin.ch/rest/services/profile.json';

/**
 * Built-in routes, in the order the app lists them (the first one is the default route).
 * `waypoints.at`: 'start' | 'end' | 'highest' | [lat, lon] (snapped to the closest track point).
 * `track: 'osm'`: the track was planned on OpenStreetMap roads (credited on the map).
 * `portal: true`: one way, and a portal at the finish leads back to the start (RouteMeta.portal).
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
  {
    slug: 'zuerich-wm',
    id: 'builtin-zuerich-wm',
    // City circuit of the 2024 Road World Championships (official GPX of the organisers).
    gpx: 'GPX/zuerich-wm.gpx',
    name: 'Zürich – WM-Runde 2024',
    waypoints: [
      { name: 'Sechseläutenplatz', at: 'start' },
      { name: 'Witikon', at: [47.358, 8.593] },
      { name: 'Binz', at: [47.3566, 8.6263] },
      { name: 'Zumikon', at: [47.334, 8.6238] },
      { name: 'Küsnacht', at: [47.318, 8.583] },
      { name: 'Zollikon', at: [47.3403, 8.573] },
    ],
  },
  {
    slug: 'lavaux',
    id: 'builtin-lavaux',
    // Loop from Cully: up through the vineyards on the Corniche, back along the lake.
    gpx: 'GPX/lavaux.gpx',
    name: 'Lavaux – Corniche und Genfersee',
    track: 'osm',
    waypoints: [
      { name: 'Cully', at: 'start' },
      { name: 'Villette', at: [46.495, 6.7081] },
      { name: 'Epesses', at: [46.4912, 6.7478] },
      { name: 'Chexbres', at: [46.4818, 6.7793] },
      { name: 'St-Saphorin', at: [46.4727, 6.797] },
    ],
  },
  {
    slug: 'lugano-morcote',
    id: 'builtin-lugano-morcote',
    // Loop around the Ceresio peninsula, back over the Collina d’Oro.
    gpx: 'GPX/lugano-morcote.gpx',
    name: 'Lugano – Morcote – Lugano',
    track: 'osm',
    waypoints: [
      { name: 'Lugano', at: 'start' },
      { name: 'Melide', at: [45.9572, 8.9474] },
      { name: 'Morcote', at: [45.9236, 8.9149] },
      { name: 'Figino', at: [45.9526, 8.9084] },
      { name: 'Montagnola', at: [45.9824, 8.9147] },
    ],
  },
  {
    slug: 'lac-de-joux',
    id: 'builtin-lac-de-joux',
    // Loop around the lake, west shore first.
    gpx: 'GPX/lac-de-joux.gpx',
    name: 'Rund um den Lac de Joux',
    track: 'osm',
    waypoints: [
      { name: 'Le Sentier', at: 'start' },
      { name: 'Le Lieu', at: [46.6435, 6.2768] },
      { name: 'Le Pont', at: [46.6666, 6.3301] },
      { name: 'L’Abbaye', at: [46.6494, 6.3197] },
    ],
  },
  {
    slug: 'albis-buchenegg',
    id: 'builtin-albis-buchenegg',
    // Two passes above Zürich, from Adliswil.
    gpx: 'GPX/albis-buchenegg.gpx',
    name: 'Albispass – Türlersee – Buchenegg',
    track: 'osm',
    waypoints: [
      { name: 'Adliswil', at: 'start' },
      { name: 'Albispass', at: [47.276, 8.5212] },
      { name: 'Türlersee', at: [47.2668, 8.5144] },
      { name: 'Aeugstertal', at: [47.2839, 8.4866] },
      { name: 'Buchenegg', at: [47.2961, 8.5078] },
    ],
  },
  {
    slug: 'appenzell',
    id: 'builtin-appenzell',
    // Rolling loop through the Appenzell hills.
    gpx: 'GPX/appenzell.gpx',
    name: 'Appenzell – Trogen – Gais',
    track: 'osm',
    waypoints: [
      { name: 'Appenzell', at: 'start' },
      { name: 'Haslen', at: [47.3702, 9.3679] },
      { name: 'Teufen', at: [47.3894, 9.3906] },
      { name: 'Trogen', at: [47.4071, 9.4611] },
      { name: 'Gais', at: [47.3615, 9.4535] },
    ],
  },
  {
    slug: 'bruenig',
    id: 'builtin-bruenig',
    // One way over the pass; a portal at the end leads back to the start.
    gpx: 'GPX/bruenig.gpx',
    name: 'Sarnen – Brünig – Meiringen',
    track: 'osm',
    portal: true,
    waypoints: [
      { name: 'Sarnen', at: 'start' },
      { name: 'Giswil', at: [46.833, 8.181] },
      { name: 'Lungern', at: [46.786, 8.1599] },
      { name: 'Brünigpass', at: [46.7565, 8.1366] },
      { name: 'Meiringen', at: 'end' },
    ],
  },
  {
    slug: 'oberalp',
    id: 'builtin-oberalp',
    // One way over the pass, portal back to the start.
    gpx: 'GPX/oberalp.gpx',
    name: 'Andermatt – Oberalp – Disentis',
    track: 'osm',
    portal: true,
    waypoints: [
      { name: 'Andermatt', at: 'start' },
      { name: 'Oberalppass', at: [46.6587, 8.6712] },
      { name: 'Tschamut', at: [46.6557, 8.7096] },
      { name: 'Sedrun', at: [46.68, 8.7747] },
      { name: 'Disentis', at: 'end' },
    ],
  },
  {
    slug: 'weissenstein-balmberg',
    id: 'builtin-weissenstein-balmberg',
    // Two of the steepest Jura roads in one loop.
    gpx: 'GPX/weissenstein-balmberg.gpx',
    name: 'Solothurn – Weissenstein – Balmberg',
    track: 'osm',
    waypoints: [
      { name: 'Solothurn', at: 'start' },
      { name: 'Oberdorf', at: [47.232, 7.5009] },
      { name: 'Weissenstein', at: [47.2552, 7.5083] },
      { name: 'Gänsbrunnen', at: [47.262, 7.472] },
      { name: 'Balmberg', at: [47.2638, 7.5396] },
      { name: 'Günsberg', at: [47.262, 7.5712] },
    ],
  },
  {
    slug: 'grosse-scheidegg',
    id: 'builtin-grosse-scheidegg',
    // One way over the pass, portal back to the start.
    gpx: 'GPX/grosse-scheidegg.gpx',
    name: 'Meiringen – Grosse Scheidegg – Grindelwald',
    track: 'osm',
    portal: true,
    waypoints: [
      { name: 'Meiringen', at: 'start' },
      { name: 'Rosenlaui', at: [46.6796, 8.1554] },
      { name: 'Schwarzwaldalp', at: [46.6751, 8.1342] },
      { name: 'Grosse Scheidegg', at: [46.656, 8.1019] },
      { name: 'Grindelwald', at: 'end' },
    ],
  },
];

/**
 * Tunnels, galleries and bridges per route (slug → [from, to] in metres along the GPX track), from OpenStreetMap,
 * for tracks without their own elevation: the terrain model shows the hill above or the valley below the road there.
 */
const STRUCTURES = JSON.parse(readFileSync(join(ROOT, 'GPX/structures.json'), 'utf8'));

/** Distance (m) the near terrain must keep around the track (checked by --route-only). */
const NEAR_MARGIN_M = 1600;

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

/** fetch() with a disk cache of successful responses (the terrain builder retries failures itself). */
async function cachedFetch(url, init) {
  mkdirSync(CACHE, { recursive: true });
  const key = createHash('sha256')
    .update(url + (init?.body ?? ''))
    .digest('hex')
    .slice(0, 32);
  const file = join(CACHE, key);
  if (existsSync(file)) return new Response(readFileSync(file));
  const res = await fetch(url, init);
  if (!res.ok) return res;
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(file, buf);
  return new Response(buf);
}

async function fetchRetry(url, init, tries = 6) {
  let wait = 800;
  for (let k = 0; ; k++) {
    try {
      const res = await cachedFetch(url, init);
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

/**
 * The same for tracks without elevation: even slope between the two ends of every known structure, and across
 * short dips and bumps (≤ 70 m, e.g. a culvert) that no road could follow: > 3 m off the line between their ends.
 */
function bridgeStructures(dense, spans) {
  const d = [0];
  for (let i = 1; i < dense.length; i++)
    d.push(d[i - 1] + Math.hypot(dense[i].e - dense[i - 1].e, dense[i].n - dense[i - 1].n));
  const changed = new Set();
  const level = (a, b) => {
    const from = dense[a].ele;
    const slope = (dense[b].ele - from) / (d[b] - d[a]);
    for (let i = a + 1; i < b; i++) {
      dense[i].ele = from + slope * (d[i] - d[a]);
      changed.add(i);
    }
  };
  for (const [from, to] of spans) {
    let a = d.findIndex((x) => x > from) - 1;
    let b = d.findIndex((x) => x >= to);
    if (b < 0) b = d.length - 1;
    if (a < 0) a = 0;
    if (b > a + 1) level(a, b);
  }
  for (let a = 0; a < dense.length - 2; a++) {
    for (let b = a + 2; b < dense.length && d[b] - d[a] <= 70; b++) {
      const slope = (dense[b].ele - dense[a].ele) / (d[b] - d[a]);
      if (Math.abs(slope) > 0.12) continue;
      let off = 0;
      for (let i = a + 1; i < b; i++)
        off = Math.max(off, Math.abs(dense[i].ele - dense[a].ele - slope * (d[i] - d[a])));
      if (off > 3) {
        level(a, b);
        break;
      }
    }
  }
  return changed.size;
}

// ---------- terrain (shared with the browser) ----------

/** Loads app/src/routes/terrain/build.ts through Vite (TypeScript, the app's '@' alias). */
async function loadTerrainBuilder() {
  const { createServer } = await import(
    pathToFileURL(join(ROOT, 'app/node_modules/vite/dist/node/index.js')).href
  );
  const server = await createServer({
    root: join(ROOT, 'app'),
    configFile: join(ROOT, 'app/vite.config.ts'),
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  const mod = await server.ssrLoadModule('/src/routes/terrain/build.ts');
  return { buildTerrain: mod.buildTerrain, planTerrain: mod.planTerrain, close: () => server.close() };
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
    ...(cfg.track ? { track: cfg.track } : {}),
    ...(cfg.portal ? { portal: true } : {}),
    points: dense.map((p) => [+p.lat.toFixed(6), +p.lon.toFixed(6), +p.ele.toFixed(1)]),
    waypoints,
  };
  writeFileSync(join(OUT, `${cfg.slug}.route.json`), JSON.stringify(route));
}

// ---------- one route ----------
async function build(cfg, builder, { routeOnly = false } = {}) {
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
  if (!dense.some((p) => Number.isFinite(p.gpxEle))) {
    const levelled = bridgeStructures(dense, STRUCTURES[cfg.slug] ?? []);
    console.log(`  ${levelled} points in tunnels, on bridges and over culverts levelled`);
  }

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

  const track = dense.map((p) => ({ e: p.e, n: p.n }));
  const plan = builder.planTerrain(track, 'high');
  if (!plan) throw new Error('route too large for a terrain file');
  const cells = (g) => `${g.cols}×${g.rows} @ ${g.cell} m`;
  console.log(
    `  terrain: near ${cells(plan.near)}, far ${cells(plan.far)}, cover ${plan.coverNear.cell} / ${plan.coverFar.cell} m, ` +
      `${plan.tiles.length} vector tiles, ≈ ${plan.requests} requests`,
  );
  let lastPct = -1;
  const file = Buffer.from(
    await builder.buildTerrain(track, {
      routeId: cfg.id,
      detail: 'high',
      landmarks,
      fetcher: cachedFetch,
      concurrency: 4,
      onProgress: (f, phase) => {
        const pct = Math.floor(f * 100);
        if (pct !== lastPct) process.stdout.write(`\r    ${phase} ${pct} %   `);
        lastPct = pct;
      },
    }),
  );
  process.stdout.write('\n');
  const head = JSON.parse(
    (() => {
      const raw = inflateRawSync(file);
      return raw.subarray(4, 4 + raw.readUInt32LE(0)).toString('utf8');
    })(),
  );
  const towns = head.towns ?? [];
  console.log(
    `  ${towns.length} town signs: ${towns.map((t) => `${t.kind === 'enter' ? '→' : '←'}${t.name} ${(t.d / 1000).toFixed(2)}`).join(', ')}`,
  );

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
const builder = routeOnly ? null : await loadTerrainBuilder();
try {
  for (const cfg of ROUTES) if (!only || cfg.slug === only) await build(cfg, builder, { routeOnly });
} finally {
  await builder?.close();
}
writeIndex();
console.log('\nDone. Data © swisstopo.');
