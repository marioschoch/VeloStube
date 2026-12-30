/**
 * Routes that ride the same road more than once (out-and-back like Nods – Chasseral – Nods, lollipops): the 3D
 * world must build that road, its props and its signs once, and riders must turn around on the road instead of
 * flipping on the spot. Pure functions over the processed route (LV95 metres), no three.js.
 */
import type { ProcessedRoute } from '@/routes/model';

/** Two passes this close are the same road (an out-and-back course ≈ 0 m, two GPS recordings a few metres). */
const SAME_ROAD_M = 5;
/** …if they run parallel or opposite (|cos| ≥ 0.85, within ≈ 30°)… */
const PARALLEL = 0.85;
/** …for at least this many consecutive points (≈ 50 m), so the two legs of a tight hairpin never merge. */
const MIN_RUN = 6;
/** Direction change that counts as turning back on the spot (cos ≤ −0.95, more than ≈ 162°). */
const REVERSAL_COS = -0.95;

export interface CourseLayout {
  /** Spacing of the route points (m); point i sits at course distance `d[i]`. */
  step: number;
  d: number[];
  loop: boolean;
  /** Per route point: the first point of the route on the same piece of road (the point itself where it is new). */
  canon: Int32Array;
  /** Per segment i (point i → i + 1, wrapping on loops): 0 where it repeats road an earlier segment already has. */
  drawn: Uint8Array;
  /** Course distances where the route turns back on itself (U-turns), ascending. */
  reversals: number[];
}

/** Which points repeat earlier road, which segments build road, and where the route turns back. */
export function analyseCourse(route: ProcessedRoute): CourseLayout {
  const pts = route.points;
  const n = pts.length;
  const loop = route.meta.loop;
  const d = pts.map((p) => p.d);
  const step = n > 1 ? pts[1]!.d - pts[0]!.d : 10;
  const at = (i: number) => (loop ? pts[((i % n) + n) % n]! : pts[Math.max(0, Math.min(n - 1, i))]!);

  const tangent = (i: number): [number, number] => {
    const a = at(i - 1);
    const b = at(i + 1);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    return len > 1e-6 ? [dx / len, dz / len] : [0, 0];
  };

  // 1. Candidate: the nearest earlier point on the same road (spatial hash, 10 m cells).
  const cand = new Int32Array(n).fill(-1);
  const CELL = 10;
  const grid = new Map<string, number[]>();
  const cellKey = (cx: number, cz: number) => `${cx},${cz}`;
  for (let i = 0; i < n; i++) {
    const p = pts[i]!;
    const cx = Math.floor(p.x / CELL);
    const cz = Math.floor(p.z / CELL);
    const ti = tangent(i);
    let best = -1;
    let bd = SAME_ROAD_M;
    for (let gx = cx - 1; gx <= cx + 1; gx++)
      for (let gz = cz - 1; gz <= cz + 1; gz++)
        for (const j of grid.get(cellKey(gx, gz)) ?? []) {
          if (i - j < 2) continue;
          const q = pts[j]!;
          const dd = Math.hypot(q.x - p.x, q.z - p.z);
          if (dd >= bd) continue;
          const tj = tangent(j);
          if (Math.abs(ti[0] * tj[0] + ti[1] * tj[1]) < PARALLEL) continue;
          best = j;
          bd = dd;
        }
    cand[i] = best;
    const k = cellKey(cx, cz);
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  }

  // 2. Only long runs are repeated road; short ones are road legs that happen to pass close by.
  for (let i = 0; i < n;) {
    if (cand[i]! < 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && cand[j]! >= 0) j++;
    if (j - i < MIN_RUN) for (let k = i; k < j; k++) cand[k] = -1;
    i = j;
  }

  // 3. Canonical point (follow chains: a third pass maps through the second to the first).
  const canon = new Int32Array(n);
  for (let i = 0; i < n; i++) canon[i] = cand[i]! >= 0 ? canon[cand[i]!]! : i;

  // 4. A segment is a repeat when both ends sit on (nearly) consecutive points of road that already exists.
  const segs = loop ? n : n - 1;
  const drawn = new Uint8Array(Math.max(0, n));
  for (let i = 0; i < segs; i++) {
    const a = canon[i]!;
    const b = canon[(i + 1) % n]!;
    const repeat = a === b || (Math.abs(a - b) <= 2 && Math.min(a, b) < i);
    drawn[i] = repeat ? 0 : 1;
  }

  // 5. U-turns: the previous and next non-degenerate chords point in opposite directions.
  const chord = (i: number, dir: 1 | -1): [number, number] | null => {
    const p = at(i);
    for (let k = 1; k <= 3; k++) {
      const j = i + dir * k;
      if (!loop && (j < 0 || j >= n)) return null;
      const q = at(j);
      const dx = (q.x - p.x) * dir;
      const dz = (q.z - p.z) * dir;
      const len = Math.hypot(dx, dz);
      if (len >= 1) return [dx / len, dz / len];
    }
    return null;
  };
  const reversals: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = chord(i, -1);
    const b = chord(i, 1);
    if (!a || !b || a[0] * b[0] + a[1] * b[1] > REVERSAL_COS) continue;
    const last = reversals[reversals.length - 1];
    if (last !== undefined && d[i]! - last < 3 * step) continue;
    reversals.push(d[i]!);
  }
  return { step, d, loop, canon, drawn, reversals };
}

function pointIndex(layout: CourseLayout, d: number): number {
  const n = layout.d.length;
  const i = Math.round(d / layout.step);
  return layout.loop ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i));
}

/** Course distance of the road that course distance `d` rides on (itself where the road is new). */
export function canonicalD(layout: CourseLayout, d: number): number {
  const i = pointIndex(layout, d);
  const c = layout.canon[i]!;
  return c === i ? d : layout.d[c]!;
}

/** Whether the road under course distance `d` is built by this stretch of the course. */
export function drawnAt(layout: CourseLayout, d: number): boolean {
  const n = layout.d.length;
  let i = Math.floor(d / layout.step);
  i = layout.loop ? ((i % n) + n) % n : Math.max(0, Math.min(n - 2, i));
  return layout.drawn[i] === 1;
}

/**
 * Chunks that hold the road from `behind` metres before to `radius` metres after the rider (seen in riding
 * direction `dir`), nearest first by course distance.
 */
export function wantedChunks(
  layout: CourseLayout,
  d: number,
  radius: number,
  chunkM: number,
  chunkCount: number,
  behind = radius,
  dir: 1 | -1 = 1,
): number[] {
  const n = layout.d.length;
  const prio = new Map<number, number>();
  const add = (chunk: number, dist: number) => {
    const k = Math.max(0, Math.min(chunkCount - 1, chunk));
    const p = prio.get(k);
    if (p === undefined || dist < p) prio.set(k, dist);
  };
  const i0 = Math.floor((d - (dir > 0 ? behind : radius)) / layout.step);
  const i1 = Math.ceil((d + (dir > 0 ? radius : behind)) / layout.step);
  for (let k = i0; k <= i1; k++) {
    let i = k;
    if (layout.loop) i = ((k % n) + n) % n;
    else if (k < 0 || k >= n) continue;
    const dist = Math.abs(k * layout.step - d);
    const c = layout.canon[i]!;
    add(Math.floor(layout.d[c]! / chunkM), dist);
    // a repeated stretch that still draws a joint (e.g. where a lollipop's loop meets its stem)
    if (c !== i && (layout.drawn[i] === 1 || layout.drawn[(i - 1 + n) % n] === 1))
      add(Math.floor(layout.d[i]! / chunkM), dist);
  }
  return [...prio.entries()].sort((a, b) => a[1] - b[1]).map(([k]) => k);
}

/** First U-turn strictly between course distances a and b (either order), if any. */
export function reversalBetween(layout: CourseLayout, a: number, b: number): number | null {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (const r of layout.reversals) if (r > lo && r < hi) return r;
  return null;
}

export interface UTurnPose {
  /** Along the approach direction, relative to the turning point (≤ 0). */
  along: number;
  /** Lateral offset to the right of the approach direction. */
  right: number;
  /** Heading as (along, right) components, unit length. */
  fwdAlong: number;
  fwdRight: number;
}

/**
 * Riding through a U-turn at course distance `r`: instead of reversing on the spot and jumping across the road,
 * the rider follows a half ellipse from their lane to the opposite lane that just reaches the turning point.
 * `lateral` is the rider's lane (m, + = right of their direction of travel), `dir` their direction on the course.
 * Returns null outside the turn; at its edges the pose equals the plain course pose.
 */
export function uTurnPose(r: number, d: number, lateral: number, dir: 1 | -1): UTurnPose | null {
  const lc = lateral * dir; // lane relative to the course direction before the turn
  const a = Math.max(1.2, 1.2 * Math.abs(lc));
  const u = d - r;
  if (Math.abs(u) >= a) return null;
  const th = (Math.PI * (u + a)) / (2 * a); // 0 → π through the turn
  const b = Math.abs(lc) >= 0.3 ? lc : 0.3 * (lc < 0 ? -1 : 1);
  let fa = a * Math.cos(th);
  let fr = -b * Math.sin(th);
  const len = Math.hypot(fa, fr) || 1;
  fa = (fa / len) * dir;
  fr = (fr / len) * dir;
  return { along: -a + a * Math.sin(th), right: lc * Math.cos(th), fwdAlong: fa, fwdRight: fr };
}
