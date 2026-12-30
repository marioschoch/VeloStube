import type { ProcessedRoute } from '@/routes/model';

/** Every outline has the same number of points, so one can morph into another. */
export const PROFILE_POINTS = 120;

/** Elevation profile as `PROFILE_POINTS` heights between 0 (lowest point) and 1 (highest). */
export function profileOf(route: ProcessedRoute): number[] {
  const pts = route.points;
  const L = route.meta.distanceM;
  const out: number[] = [];
  let i = 0;
  for (let k = 0; k < PROFILE_POINTS; k++) {
    const d = (k / (PROFILE_POINTS - 1)) * L;
    while (i < pts.length - 1 && pts[i + 1]!.d <= d) i++;
    out.push(pts[i]!.y);
  }
  const lo = Math.min(...out);
  // a flat route stays flat instead of being blown up into an Alpine stage
  const span = Math.max(90, Math.max(...out) - lo);
  return out.map((y) => Number(((y - lo) / span).toFixed(3)));
}

/** Highest point: where along the route (0…1) and its altitude (m). */
export function topOf(route: ProcessedRoute): { at: number; y: number } {
  let best = route.points[0]!;
  for (const p of route.points) if (p.y > best.y) best = p;
  return { at: best.d / route.meta.distanceM, y: Math.round(best.y) };
}

export interface RouteFacts {
  id: string;
  name: string;
  km: number;
  ascent: number;
  top: { at: number; y: number };
  profile: number[];
}

export function factsOf(route: ProcessedRoute): RouteFacts {
  return {
    id: route.id,
    name: route.meta.name,
    km: Math.round(route.meta.distanceM / 100) / 10,
    ascent: Math.round(route.meta.ascentM),
    top: topOf(route),
    profile: profileOf(route),
  };
}

/** SVG outlines in a 1000 × 100 box: the line along the profile, and the area below it. */
export function profilePaths(profile: readonly number[]): { line: string; area: string } {
  const n = profile.length - 1;
  const line = profile
    .map((h, i) => `${i ? 'L' : 'M'}${((i / n) * 1000).toFixed(1)} ${(96 - h * 92).toFixed(1)}`)
    .join(' ');
  return { line, area: `${line} L1000 101 L0 101 Z` };
}
