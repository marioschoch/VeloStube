/**
 * Smooth centreline of a course: uniform Catmull-Rom through the evenly spaced route points. Road mesh, riders and
 * roadside objects all use it, so nobody rides beside the asphalt and headings never jump at a route point.
 * Course coordinates (x = E − E0, y, z = −(N − N0)).
 */
import type { Course } from '@/routes/course';
import { reversalBetween, type CourseLayout } from './retrace';

export interface PathPose {
  x: number;
  y: number;
  z: number;
  /** Unit tangent in the ground plane (direction of increasing d). */
  tx: number;
  tz: number;
  /** Slope dy/ds along the direction of increasing d. */
  slope: number;
}

export class CoursePath {
  constructor(
    readonly course: Course,
    private readonly layout: CourseLayout,
  ) {}

  pose(dIn: number, out: PathPose = { x: 0, y: 0, z: 0, tx: 1, tz: 0, slope: 0 }): PathPose {
    const c = this.course;
    const STEP = this.layout.step;
    const L = c.length;
    const d = c.loop ? dIn : Math.max(0, Math.min(L, dIn));
    const i = Math.floor(d / STEP);
    const t = d / STEP - i;
    const p1 = c.sample(i * STEP);
    const p2 = c.sample((i + 1) * STEP);
    let p0 = c.sample((i - 1) * STEP);
    let p3 = c.sample((i + 2) * STEP);
    // A spline through a U-turn hooks: continue straight on past the turning point instead.
    if (reversalBetween(this.layout, (i - 1) * STEP, i * STEP + 0.01) !== null) p0 = mirror(p1, p2);
    if (reversalBetween(this.layout, (i + 1) * STEP - 0.01, (i + 2) * STEP) !== null) p3 = mirror(p2, p1);
    const cr = (a: number, b: number, e: number, f: number) =>
      b + 0.5 * t * (e - a + t * (2 * a - 5 * b + 4 * e - f + t * (3 * (b - e) + f - a)));
    const dr = (a: number, b: number, e: number, f: number) =>
      0.5 * (e - a + t * (2 * (2 * a - 5 * b + 4 * e - f) + 3 * t * (3 * (b - e) + f - a)));
    out.x = cr(p0.x, p1.x, p2.x, p3.x);
    out.y = cr(p0.y, p1.y, p2.y, p3.y);
    out.z = cr(p0.z, p1.z, p2.z, p3.z);
    let tx = dr(p0.x, p1.x, p2.x, p3.x);
    let tz = dr(p0.z, p1.z, p2.z, p3.z);
    let len = Math.hypot(tx, tz);
    if (len < 1e-3) {
      tx = p2.x - p1.x;
      tz = p2.z - p1.z;
      len = Math.hypot(tx, tz);
    }
    if (len < 1e-6) {
      tx = 1;
      tz = 0;
      len = 1;
    }
    out.tx = tx / len;
    out.tz = tz / len;
    out.slope = dr(p0.y, p1.y, p2.y, p3.y) / Math.max(len, 1);
    return out;
  }

  /** Signed curvature (1/m, + = right-hand bend for increasing d), averaged over ± `half` metres. */
  curvature(d: number, half = 6): number {
    const a = this.pose(d - half);
    const b = this.pose(d + half);
    const cross = a.tx * b.tz - a.tz * b.tx;
    const dot = a.tx * b.tx + a.tz * b.tz;
    return Math.atan2(cross, dot) / (2 * half);
  }
}

function mirror(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) {
  return { x: 2 * a.x - b.x, y: 2 * a.y - b.y, z: 2 * a.z - b.z } as ReturnType<Course['sample']>;
}
