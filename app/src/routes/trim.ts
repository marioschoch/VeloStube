/**
 * Cut the start and/or end off a GPX track before import (privacy: many tracks start at the rider's door).
 * The cut-off parts are dropped before anything is stored, so they are never synced or proposed publicly.
 */
import { tr } from '@/ui/i18n';
import type { GpxPoint, GpxWaypoint, ParsedGpx } from './gpx';
import { wgs84ToLv95 } from './lv95';

/** Shortest route that may remain after trimming (m). */
export const MIN_TRIMMED_M = 500;

/** Cumulative planar distance (m) along the points. */
export function cumulativeDistance(points: GpxPoint[]): number[] {
  const out = new Array<number>(points.length);
  let acc = 0;
  let prev: { e: number; n: number } | null = null;
  points.forEach((p, i) => {
    const q = wgs84ToLv95(p.lat, p.lon);
    if (prev) acc += Math.hypot(q.e - prev.e, q.n - prev.n);
    out[i] = acc;
    prev = q;
  });
  return out;
}

function lerp(a: GpxPoint, b: GpxPoint, t: number): GpxPoint {
  const p: GpxPoint = { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
  if (a.ele !== undefined && b.ele !== undefined) p.ele = a.ele + (b.ele - a.ele) * t;
  return p;
}

function pointAt(points: GpxPoint[], cum: number[], d: number): GpxPoint {
  let i = 1;
  while (i < points.length - 1 && cum[i]! < d) i++;
  const span = cum[i]! - cum[i - 1]!;
  return lerp(points[i - 1]!, points[i]!, span > 0 ? (d - cum[i - 1]!) / span : 0);
}

/** Largest cut allowed at one end, given the other end's cut (m). */
export function maxTrim(totalM: number, otherM: number): number {
  return Math.max(0, totalM - otherM - MIN_TRIMMED_M);
}

/**
 * Track with `startM` cut off the start and `endM` off the end. Waypoints closer to a cut-off part than to
 * the remaining track are dropped too (a waypoint named "Zuhause" must not survive the cut).
 */
export function trimGpx(gpx: ParsedGpx, startM: number, endM: number): ParsedGpx {
  const a = Math.max(0, startM);
  const b = Math.max(0, endM);
  if (a === 0 && b === 0) return gpx;
  const cum = cumulativeDistance(gpx.points);
  const total = cum[cum.length - 1] ?? 0;
  const from = a;
  const to = total - b;
  if (to - from < MIN_TRIMMED_M) throw new Error(tr('routes.error.trimmed'));
  const kept: GpxPoint[] = [pointAt(gpx.points, cum, from)];
  const removed: GpxPoint[] = [];
  gpx.points.forEach((p, i) => {
    if (cum[i]! > from && cum[i]! < to) kept.push(p);
    else removed.push(p);
  });
  kept.push(pointAt(gpx.points, cum, to));
  const nearest = (w: GpxWaypoint, pts: GpxPoint[]) => {
    const q = wgs84ToLv95(w.lat, w.lon);
    let best = Infinity;
    for (const p of pts) {
      const r = wgs84ToLv95(p.lat, p.lon);
      best = Math.min(best, Math.hypot(r.e - q.e, r.n - q.n));
    }
    return best;
  };
  const waypoints = gpx.waypoints.filter((w) => nearest(w, kept) <= nearest(w, removed));
  return { ...gpx, points: kept, waypoints };
}
