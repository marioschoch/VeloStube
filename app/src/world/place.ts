/** Everything placement code needs to know about a spot beside the road. Route coordinates (x east, z south). */
import type { Obstacles } from './obstacles';
import type { CoursePath, PathPose } from './path';
import { drawnAt, type CourseLayout } from './retrace';
import { COVER } from './terrain/data';
import { ROAD_HALF, type TerrainSampler } from './terrain/sampler';

export interface Spot {
  x: number;
  y: number;
  z: number;
  /** LV95. */
  e: number;
  n: number;
  /** Unit direction of the road and unit vector to its right. */
  tx: number;
  tz: number;
  rx: number;
  rz: number;
}

/** Edge of the road mesh (m from the centreline) and how far its verge drops there. */
const VERGE_OUT = ROAD_HALF + 2.4;
/** In town that whole strip is pavement: its width beyond the asphalt (m). */
export const PAVED = VERGE_OUT - ROAD_HALF;
const VERGE_DROP = 0.19;

export class Place {
  private readonly pose: PathPose = { x: 0, y: 0, z: 0, tx: 1, tz: 0, slope: 0 };

  constructor(
    readonly path: CoursePath,
    readonly layout: CourseLayout,
    readonly sampler: TerrainSampler,
    readonly obstacles: Obstacles,
    /** Height of the drawn ground at LV95 (e, n). */
    readonly surface: (e: number, n: number) => number,
    readonly originE: number,
    readonly originN: number,
    readonly seed: number,
  ) {}

  /** Ground position at course distance d, `lateral` metres to the right of the centreline. */
  at(d: number, lateral: number): Spot {
    const p = this.path.pose(d, this.pose);
    const rx = -p.tz;
    const rz = p.tx;
    const x = p.x + rx * lateral;
    const z = p.z + rz * lateral;
    const e = x + this.originE;
    const n = this.originN - z;
    const a = Math.abs(lateral);
    const y =
      a <= VERGE_OUT
        ? p.y - VERGE_DROP * Math.max(0, (a - ROAD_HALF) / (VERGE_OUT - ROAD_HALF))
        : this.surface(e, n);
    return { x, y, z, e, n, tx: p.tx, tz: p.tz, rx, rz };
  }

  ground(x: number, z: number): number {
    return this.surface(x + this.originE, this.originN - z);
  }

  drawn(d: number): boolean {
    return drawnAt(this.layout, d);
  }

  roadDist(e: number, n: number): number {
    return this.sampler.road(e, n).dist;
  }

  /** 0 open country … 1 built-up area. */
  town(x: number, z: number): number {
    const e = x + this.originE;
    const n = this.originN - z;
    let hits = 0;
    for (const r of [12, 26])
      for (const [i, j] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const)
        // prettier-ignore
        if (this.sampler.cover(e + i * r, n + j * r) === COVER.settlement) hits++;
    return Math.max(0, Math.min(1, (hits - 2) / 4));
  }

  /** Whether the road is drawn with pavements at course distance d (road.ts blends them in from 0.35 on). */
  paved(d: number): boolean {
    for (const dd of [d - 2.5, d, d + 2.5]) {
      const p = this.path.pose(dd, this.pose);
      if (this.town(p.x, p.z) > 0.3) return true;
    }
    return false;
  }
}
