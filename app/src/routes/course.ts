import type { ProcessedRoute, RoutePoint } from './model';

export interface CourseSample {
  /** Distance along the course (m), wrapped into [0, length) for loops. */
  d: number;
  /** World coordinates relative to the route origin: x = E − E0, y = height, z = −(N − N0). */
  x: number;
  y: number;
  z: number;
  gradePct: number;
  lat: number;
  lon: number;
  /** Heading in the x/z plane (rad), 0 = +x (east). */
  heading: number;
}

export interface Course {
  readonly id: string;
  readonly name: string;
  readonly length: number;
  readonly loop: boolean;
  /** One way, with a portal at the finish that leads back to the start. */
  readonly portal: boolean;
  readonly route: ProcessedRoute | null;
  sample(d: number): CourseSample;
}

/** Length of a lap (m) where the ride goes on past the finish – a loop or a portal – otherwise null. */
export function lapLength(c: Course): number | null {
  return (c.loop || c.portal) && Number.isFinite(c.length) ? c.length : null;
}

/** Endless flat road (used when no route is chosen, e.g. tests). */
export class FlatCourse implements Course {
  readonly id = 'flat';
  readonly name = 'Flach';
  readonly length = Number.POSITIVE_INFINITY;
  readonly loop = false;
  readonly portal = false;
  readonly route = null;
  sample(d: number): CourseSample {
    return { d, x: d, y: 500, z: 0, gradePct: 0, lat: 46.95, lon: 7.44 + d / 76000, heading: 0 };
  }
}

/** Course over a processed route with linear interpolation between 10 m points. */
export class RouteCourse implements Course {
  readonly id: string;
  readonly name: string;
  readonly length: number;
  readonly loop: boolean;
  readonly portal: boolean;
  private readonly pts: RoutePoint[];
  private readonly originE: number;
  private readonly originN: number;

  constructor(readonly route: ProcessedRoute) {
    this.id = route.id;
    this.name = route.meta.name;
    this.pts = route.points;
    this.length = route.meta.distanceM;
    this.loop = route.meta.loop;
    this.portal = !this.loop && !!route.meta.portal;
    this.originE = route.meta.originE;
    this.originN = route.meta.originN;
  }

  /** Index i such that pts[i].d <= d < pts[i+1].d. */
  private index(d: number): number {
    const p = this.pts;
    let lo = 0;
    let hi = p.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (p[mid]!.d <= d) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  wrap(d: number): number {
    if (!this.loop) return Math.max(0, Math.min(this.length, d));
    const L = this.length;
    return ((d % L) + L) % L;
  }

  sample(dIn: number): CourseSample {
    const d = this.wrap(dIn);
    const p = this.pts;
    if (p.length === 1) {
      const a = p[0]!;
      return {
        d,
        x: a.x - this.originE,
        y: a.y,
        z: -(a.z - this.originN),
        gradePct: 0,
        lat: a.lat,
        lon: a.lon,
        heading: 0,
      };
    }
    const i = Math.min(this.index(d), p.length - 2);
    let a = p[i]!;
    let b = p[i + 1]!;
    // Loops are periodic (no duplicated closing point): past the last point, interpolate towards the start.
    const lastP = p[p.length - 1]!;
    if (this.loop && d >= lastP.d) {
      a = lastP;
      b = { ...p[0]!, d: this.length };
    }
    const seg = b.d - a.d || 1;
    const t = Math.max(0, Math.min(1, (d - a.d) / seg));
    const lerp = (u: number, v: number) => u + (v - u) * t;
    const e = lerp(a.x, b.x);
    const n = lerp(a.z, b.z);
    return {
      d,
      x: e - this.originE,
      y: lerp(a.y, b.y),
      z: -(n - this.originN),
      gradePct: lerp(a.grade, b.grade),
      lat: lerp(a.lat, b.lat),
      lon: lerp(a.lon, b.lon),
      heading: Math.atan2(-(b.z - a.z), b.x - a.x),
    };
  }
}
