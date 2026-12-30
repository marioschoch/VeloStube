/**
 * Landscape for routes without survey data (abroad, or a file that could not be built): hills that pass exactly
 * through the route's own elevation profile, with forests, villages and lakes. Same format as the real terrain, so
 * everything else works alike.
 */
import type { ProcessedRoute } from '@/routes/model';
import { fbm, hashSeed, rng } from './rng';
import {
  BUILDING_KIND,
  COVER,
  type Building,
  type CoverGrid,
  type HeightGrid,
  type TerrainData,
} from './terrain/data';

const FAR_MARGIN = 7000;
const NEAR_MARGIN = 1300;
/** Upper limits for the grids, so that a 300 km route still fits in memory. */
const MAX_NEAR = 1_600_000;
const MAX_FAR = 500_000;

interface Coarse {
  e0: number;
  n0: number;
  cell: number;
  cols: number;
  rows: number;
  /** Smoothed route elevation, spread over the whole area. */
  base: Float32Array;
  /** Distance to the route (m). */
  dist: Float32Array;
}

/** Spread the elevations of the route over a coarse grid (pull–push) and measure the distance to it. */
function spread(route: ProcessedRoute, e0: number, n0: number, w: number, h: number): Coarse {
  const cell = Math.max(100, Math.ceil(Math.sqrt((w * h) / 250_000) / 50) * 50);
  const cols = Math.ceil(w / cell) + 2;
  const rows = Math.ceil(h / cell) + 2;
  let sum = new Float32Array(cols * rows);
  let wgt = new Float32Array(cols * rows);
  const dist = new Float32Array(cols * rows).fill(1e6);
  for (const p of route.points) {
    const i = Math.round((p.x - e0) / cell);
    const j = Math.round((n0 - p.z) / cell);
    const k = j * cols + i;
    sum[k]! += p.y;
    wgt[k]! += 1;
    dist[k] = 0;
  }
  // pull: average down until one cell is left
  const levels: { sum: Float32Array; wgt: Float32Array; cols: number; rows: number }[] = [];
  let C = cols;
  let Rr = rows;
  for (let k = 0; k < sum.length; k++)
    if (wgt[k]! > 0) {
      sum[k]! /= wgt[k]!;
      wgt[k] = 1;
    }
  levels.push({ sum, wgt, cols: C, rows: Rr });
  while (C > 1 || Rr > 1) {
    const c2 = Math.ceil(C / 2);
    const r2 = Math.ceil(Rr / 2);
    const s2 = new Float32Array(c2 * r2);
    const w2 = new Float32Array(c2 * r2);
    for (let j = 0; j < Rr; j++)
      for (let i = 0; i < C; i++) {
        const k = j * C + i;
        const q = (j >> 1) * c2 + (i >> 1);
        s2[q]! += sum[k]! * wgt[k]!;
        w2[q]! += wgt[k]!;
      }
    for (let q = 0; q < s2.length; q++)
      if (w2[q]! > 0) {
        s2[q]! /= w2[q]!;
        w2[q] = Math.min(1, w2[q]!);
      }
    levels.push({ sum: (sum = s2), wgt: (wgt = w2), cols: (C = c2), rows: (Rr = r2) });
  }
  // push: fill the gaps from the coarser level, smoothly
  for (let l = levels.length - 2; l >= 0; l--) {
    const a = levels[l]!;
    const b = levels[l + 1]!;
    for (let j = 0; j < a.rows; j++)
      for (let i = 0; i < a.cols; i++) {
        const k = j * a.cols + i;
        if (a.wgt[k]! >= 1) continue;
        const x = Math.max(0, Math.min(b.cols - 1, (i - 0.5) / 2));
        const y = Math.max(0, Math.min(b.rows - 1, (j - 0.5) / 2));
        const i0 = Math.min(b.cols - 1, Math.floor(x));
        const j0 = Math.min(b.rows - 1, Math.floor(y));
        const i1 = Math.min(b.cols - 1, i0 + 1);
        const j1 = Math.min(b.rows - 1, j0 + 1);
        const fx = x - i0;
        const fy = y - j0;
        const v =
          (b.sum[j0 * b.cols + i0]! * (1 - fx) + b.sum[j0 * b.cols + i1]! * fx) * (1 - fy) +
          (b.sum[j1 * b.cols + i0]! * (1 - fx) + b.sum[j1 * b.cols + i1]! * fx) * fy;
        a.sum[k] = a.sum[k]! * a.wgt[k]! + v * (1 - a.wgt[k]!);
      }
  }
  // two-pass distance transform
  const D = Math.SQRT2 * cell;
  const relax = (k: number, q: number, c: number) => {
    const d = dist[q]! + c;
    if (d < dist[k]!) dist[k] = d;
  };
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      if (i > 0) relax(k, k - 1, cell);
      if (j > 0) relax(k, k - cols, cell);
      if (i > 0 && j > 0) relax(k, k - cols - 1, D);
      if (i < cols - 1 && j > 0) relax(k, k - cols + 1, D);
    }
  for (let j = rows - 1; j >= 0; j--)
    for (let i = cols - 1; i >= 0; i--) {
      const k = j * cols + i;
      if (i < cols - 1) relax(k, k + 1, cell);
      if (j < rows - 1) relax(k, k + cols, cell);
      if (i < cols - 1 && j < rows - 1) relax(k, k + cols + 1, D);
      if (i > 0 && j < rows - 1) relax(k, k + cols - 1, D);
    }
  // take the steps out of the route cells
  let base = levels[0]!.sum;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(base);
    for (let j = 1; j < rows - 1; j++)
      for (let i = 1; i < cols - 1; i++) {
        const k = j * cols + i;
        out[k] =
          (base[k]! * 4 +
            (base[k - 1]! + base[k + 1]! + base[k - cols]! + base[k + cols]!) * 2 +
            base[k - cols - 1]! + base[k - cols + 1]! + base[k + cols - 1]! + base[k + cols + 1]!) /
          16; // prettier-ignore
      }
    base = out;
  }
  return { e0, n0, cell, cols, rows, base, dist };
}

function bilinear(c: Coarse, a: Float32Array, e: number, n: number): number {
  const x = Math.max(0, Math.min(c.cols - 1.001, (e - c.e0) / c.cell));
  const y = Math.max(0, Math.min(c.rows - 1.001, (c.n0 - n) / c.cell));
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const k = j * c.cols + i;
  return (
    (a[k]! * (1 - fx) + a[k + 1]! * fx) * (1 - fy) +
    (a[k + c.cols]! * (1 - fx) + a[k + c.cols + 1]! * fx) * fy
  );
}

/** Generate terrain around a route. Yields between chunks of work so the page stays responsive. */
export async function syntheticTerrain(route: ProcessedRoute): Promise<TerrainData> {
  const seed = hashSeed(route.id);
  let e0 = Infinity;
  let e1 = -Infinity;
  let n0 = Infinity;
  let n1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of route.points) {
    e0 = Math.min(e0, p.x);
    e1 = Math.max(e1, p.x);
    n0 = Math.min(n0, p.z);
    n1 = Math.max(n1, p.z);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  // Flat rides stay in gentle country, mountain rides get mountains.
  const perKm = route.meta.ascentM / Math.max(1, route.meta.distanceM / 1000);
  const relief = Math.max(25, Math.min(1, perKm / 18) * 420 + (y1 - y0) * 0.35);
  const coarse = spread(
    route,
    e0 - FAR_MARGIN - 400,
    n1 + FAR_MARGIN + 400,
    e1 - e0 + 2 * FAR_MARGIN + 800,
    n1 - n0 + 2 * FAR_MARGIN + 800,
  );

  const lakeLevel = (e: number, n: number): number => fbm(e / 1900, n / 1900, seed + 31);
  const height = (e: number, n: number): number => {
    const d = bilinear(coarse, coarse.dist, e, n);
    const b = bilinear(coarse, coarse.base, e, n);
    const far = Math.max(0, d - 60);
    const open = 1 - Math.exp(-far / 1400);
    const hills = (fbm(e / 2100, n / 2100, seed) - 0.42) * 2;
    const ridge = 1 - Math.abs(2 * fbm(e / 3400, n / 3400, seed + 3) - 1);
    const small = (fbm(e / 240, n / 240, seed + 9) - 0.5) * Math.min(1, far / 140);
    return b + open * relief * (hills * 0.75 + ridge * ridge * open * 1.3) + small * (10 + relief * 0.05);
  };
  const wet = (e: number, n: number): boolean => {
    const d = bilinear(coarse, coarse.dist, e, n);
    return d > 220 && perKm < 14 && lakeLevel(e, n) < 0.27;
  };

  // villages strung along the road
  const R = rng(seed ^ 0x77);
  const villages: { e: number; n: number; r: number; from: number; to: number }[] = [];
  const P = route.points;
  const step = P.length > 1 ? P[1]!.d - P[0]!.d : 10;
  for (let d = 1200 + R() * 1800; d < route.meta.distanceM - 400; d += 2600 + R() * 4200) {
    const i = Math.min(P.length - 1, Math.round(d / step));
    const q = P[i]!;
    if (Math.abs(q.grade) > 7 || q.y > 1900) continue;
    const r = 170 + R() * 230;
    villages.push({
      e: q.x,
      n: q.z,
      r,
      from: Math.max(0, i - Math.round(r / step)),
      to: Math.min(P.length - 1, i + Math.round(r / step)),
    });
  }
  const buildings: Building[] = [];
  for (const v of villages) {
    let church = false;
    for (let i = v.from; i < v.to; i += Math.max(1, Math.round(21 / step))) {
      const a = P[i]!;
      const b = P[Math.min(P.length - 1, i + 1)]!;
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const tx = (b.x - a.x) / len;
      const tn = (b.z - a.z) / len;
      for (const side of [-1, 1])
        for (let row = 0; row < 3; row++) {
          if (R() < 0.3 + row * 0.2) continue;
          const lat = side * (14 + row * 27 + R() * 7);
          const along = (R() - 0.5) * 7;
          const e = a.x + tx * along + tn * lat;
          const n = a.z + tn * along - tx * lat;
          const steeple = !church && row === 1 && Math.abs(i - (v.from + v.to) / 2) < 6;
          if (steeple) church = true;
          const w = steeple ? 9 : 8 + R() * 5;
          const l = steeple ? 19 : 9 + R() * 8;
          const turn = R() < 0.5 ? 1 : 0;
          const ux = turn ? tx : tn;
          const un = turn ? tn : -tx;
          const pts = new Float64Array(8);
          [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([p, q], k) => {
            pts[k * 2] = e + (ux * p! * l) / 2 - (un * q! * w) / 2;
            pts[k * 2 + 1] = n + (un * p! * l) / 2 + (ux * q! * w) / 2;
          }); // prettier-ignore
          buildings.push({
            pts,
            h: steeple ? 11 : 5.5 + Math.floor(R() * 3) * 2.4,
            minH: 0,
            kind: steeple ? BUILDING_KIND.worship : BUILDING_KIND.generic,
          });
        }
    }
  }
  const inVillage = (e: number, n: number) => villages.some((v) => Math.hypot(e - v.e, n - v.n) < v.r);

  const cover = (e: number, n: number, h: number): number => {
    if (wet(e, n)) return COVER.water;
    if (inVillage(e, n)) return COVER.settlement;
    const f = fbm(e / 620, n / 620, seed + 17) + (fbm(e / 90, n / 90, seed + 19) - 0.5) * 0.22;
    if (h > 2050) return f > 0.62 ? COVER.rock : COVER.open;
    if (f > 0.56) return COVER.forest;
    return f > 0.535 ? COVER.openForest : COVER.open;
  };

  let last = performance.now();
  const breathe = async () => {
    if (performance.now() - last < 12) return;
    await new Promise((r) => setTimeout(r));
    last = performance.now();
  };
  const grids = async (margin: number, cell: number): Promise<[HeightGrid, CoverGrid]> => {
    const cols = Math.ceil((e1 - e0 + 2 * margin) / cell) + 1;
    const rows = Math.ceil((n1 - n0 + 2 * margin) / cell) + 1;
    const spec = { e0: e0 - margin, n0: n1 + margin, cell, cols, rows };
    const h = new Float32Array(cols * rows);
    const c = new Uint8Array(cols * rows);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const e = spec.e0 + i * cell;
        const n = spec.n0 - j * cell;
        const k = j * cols + i;
        h[k] = height(e, n);
        c[k] = cover(e, n, h[k]!);
      }
      await breathe();
    }
    fitToRoute(h, spec, route, height);
    levelLakes(h, c, cols, rows);
    return [
      { ...spec, h },
      { ...spec, c },
    ];
  };
  const area = (m: number) => (e1 - e0 + 2 * m) * (n1 - n0 + 2 * m);
  const fit = (m: number, min: number, max: number, unit: number) =>
    Math.max(min, Math.ceil(Math.sqrt(area(m) / max) / unit) * unit);
  const [far, coverFar] = await grids(FAR_MARGIN, fit(FAR_MARGIN, 100, MAX_FAR, 50));
  const [near, coverNear] = await grids(NEAR_MARGIN, fit(NEAR_MARGIN, 20, MAX_NEAR, 10));
  return {
    routeId: route.id,
    detail: 'standard',
    near,
    far,
    coverNear,
    coverFar,
    landmarks: [],
    buildings,
    trees: new Float64Array(0),
    towns: [],
    trackLengthM: 0,
  };
}

/**
 * The hills only roughly meet the road: move the ground along the route by exactly what is missing, fading out on
 * both sides, so that there are neither cuttings nor dams.
 */
function fitToRoute(
  h: Float32Array,
  g: { e0: number; n0: number; cell: number; cols: number; rows: number },
  route: ProcessedRoute,
  height: (e: number, n: number) => number,
): void {
  const R = Math.max(210, g.cell * 2.2);
  const reach = Math.ceil(R / g.cell);
  const sum = new Float32Array(h.length);
  const wgt = new Float32Array(h.length);
  const top = new Float32Array(h.length);
  const step = Math.max(1, Math.round(20 / ((route.points[1]?.d ?? 10) - (route.points[0]?.d ?? 0) || 10)));
  for (let q = 0; q < route.points.length; q += step) {
    const p = route.points[q]!;
    const miss = p.y - height(p.x, p.z);
    const x = (p.x - g.e0) / g.cell;
    const y = (g.n0 - p.z) / g.cell;
    for (let j = Math.max(0, Math.floor(y) - reach); j <= Math.min(g.rows - 1, Math.ceil(y) + reach); j++)
      for (let i = Math.max(0, Math.floor(x) - reach); i <= Math.min(g.cols - 1, Math.ceil(x) + reach); i++) {
        const t = (Math.hypot(i - x, j - y) * g.cell) / R;
        if (t >= 1) continue;
        const k = j * g.cols + i;
        // the nearest stretch of road decides, the rest only smooths
        const near = (1 - t) ** 8;
        sum[k]! += miss * near;
        wgt[k]! += near;
        top[k] = Math.max(top[k]!, (1 - t * t) ** 2);
      }
  }
  for (let k = 0; k < h.length; k++) if (wgt[k]! > 0) h[k]! += (sum[k]! / wgt[k]!) * top[k]!;
}

/** Every connected sheet of water lies level at its lowest point. */
function levelLakes(h: Float32Array, c: Uint8Array, cols: number, rows: number): void {
  const seen = new Uint8Array(h.length);
  const stack: number[] = [];
  for (let s = 0; s < h.length; s++) {
    if (seen[s] || c[s] !== COVER.water) continue;
    const members: number[] = [];
    let low = Infinity;
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      members.push(k);
      low = Math.min(low, h[k]!);
      const x = k % cols;
      const y = (k / cols) | 0;
      for (const q of [
        x > 0 ? k - 1 : -1,
        x < cols - 1 ? k + 1 : -1,
        y > 0 ? k - cols : -1,
        y < rows - 1 ? k + cols : -1,
      ])
        if (q >= 0 && !seen[q] && c[q] === COVER.water) {
          seen[q] = 1;
          stack.push(q);
        }
    }
    for (const k of members) h[k] = low;
  }
}
