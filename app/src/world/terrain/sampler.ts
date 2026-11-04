/**
 * Height, land cover and road corridor queries on real terrain (LV95 metres). The road is the authority:
 * near it the terrain is pulled to the road surface (a terrace with an embankment/cut), so the road never
 * floats above or sinks into the coarser elevation grid.
 */
import type { ProcessedRoute } from '@/routes/model';
import { COVER, gridCover, gridExtent, gridHeight, type TerrainData } from './data';

export const ROAD_HALF = 2.5;
/** Terrain sits this far below the road surface where it is flattened. */
const UNDER_ROAD = 0.15;
const BUCKET = 40;
const MAX_QUERY = 80;

export interface RoadHit {
  /** Planar distance to the road centreline (m), Infinity if none within reach. */
  dist: number;
  /** Road elevation at the closest point. */
  y: number;
}

export class TerrainSampler {
  private readonly ex: number[];
  private readonly nx: number[];
  private readonly yx: number[];
  private readonly segs: number;
  private readonly buckets = new Map<number, number[]>();
  private readonly nearExt;
  readonly minFarHeight: number;

  constructor(
    readonly data: TerrainData,
    route: ProcessedRoute,
  ) {
    const pts = route.points;
    this.ex = pts.map((p) => p.x);
    this.nx = pts.map((p) => p.z);
    this.yx = pts.map((p) => p.y);
    this.segs = route.meta.loop ? pts.length : pts.length - 1;
    for (let s = 0; s < this.segs; s++) {
      const a = s;
      const b = (s + 1) % pts.length;
      const e0 = Math.min(this.ex[a]!, this.ex[b]!);
      const e1 = Math.max(this.ex[a]!, this.ex[b]!);
      const n0 = Math.min(this.nx[a]!, this.nx[b]!);
      const n1 = Math.max(this.nx[a]!, this.nx[b]!);
      for (let i = Math.floor(e0 / BUCKET); i <= Math.floor(e1 / BUCKET); i++)
        for (let j = Math.floor(n0 / BUCKET); j <= Math.floor(n1 / BUCKET); j++) {
          const k = key(i, j);
          let list = this.buckets.get(k);
          if (!list) this.buckets.set(k, (list = []));
          list.push(s);
        }
    }
    this.nearExt = gridExtent(data.near);
    let m = Infinity;
    for (const h of data.far.h) if (h < m) m = h;
    this.minFarHeight = m;
  }

  insideNear(e: number, n: number): boolean {
    const x = this.nearExt;
    return e >= x.minE && e <= x.maxE && n >= x.minN && n <= x.maxN;
  }

  /** Raw elevation model (near grid where available, else the far grid, else its nearest edge). */
  height(e: number, n: number): number {
    const near = gridHeight(this.data.near, e, n);
    if (near !== null) return near;
    const far = gridHeight(this.data.far, e, n);
    if (far !== null) return far;
    const f = gridExtent(this.data.far);
    return gridHeight(
      this.data.far,
      Math.min(f.maxE, Math.max(f.minE, e)),
      Math.min(f.maxN, Math.max(f.minN, n)),
    )!;
  }

  cover(e: number, n: number): number {
    return gridCover(this.data.coverNear, e, n) ?? gridCover(this.data.coverFar, e, n) ?? COVER.open;
  }

  /** Closest road point within ~80 m. */
  road(e: number, n: number): RoadHit {
    let best = Infinity;
    let by = 0;
    const r = Math.ceil(MAX_QUERY / BUCKET);
    const bi = Math.floor(e / BUCKET);
    const bj = Math.floor(n / BUCKET);
    for (let i = bi - r; i <= bi + r; i++)
      for (let j = bj - r; j <= bj + r; j++) {
        const list = this.buckets.get(key(i, j));
        if (!list) continue;
        for (const s of list) {
          const a = s;
          const b = (s + 1) % this.ex.length;
          const ax = this.ex[a]!;
          const an = this.nx[a]!;
          const dx = this.ex[b]! - ax;
          const dn = this.nx[b]! - an;
          const len2 = dx * dx + dn * dn || 1;
          const t = Math.max(0, Math.min(1, ((e - ax) * dx + (n - an) * dn) / len2));
          const d = Math.hypot(e - (ax + dx * t), n - (an + dn * t));
          if (d < best) {
            best = d;
            by = this.yx[a]! + (this.yx[b]! - this.yx[a]!) * t;
          }
        }
      }
    return { dist: best, y: by };
  }

  /**
   * Terrain surface with the road corridor carved in: flat (just under the road) out to `flatR`, then blended
   * into the elevation model over `blend` metres. `flatR` must cover the mesh's cell diagonal so no triangle
   * spanning the road rises above it.
   */
  surface(e: number, n: number, flatR: number, blend = 22): number {
    const dem = this.height(e, n);
    const r = this.road(e, n);
    if (!Number.isFinite(r.dist) || r.dist >= flatR + blend) return dem;
    const road = r.y - UNDER_ROAD;
    if (r.dist <= flatR) return road;
    const t = (r.dist - flatR) / blend;
    const s = t * t * (3 - 2 * t);
    return road + (dem - road) * s;
  }
}

function key(i: number, j: number): number {
  return (i + 100_000) * 200_003 + (j + 100_000);
}

/**
 * Vertex spacing (m) of the near terrain tiles: half the elevation grid, at most 10 m
 * (standard 20 m grid → 10 m, detailed 10 m grid → 5 m).
 */
export function meshCell(data: Pick<TerrainData, 'near'>): number {
  return Math.min(10, data.near.cell / 2);
}

/** Flattening radius for a mesh with the given vertex spacing. */
export function flatRadius(cell: number): number {
  return ROAD_HALF + 0.7 + cell * Math.SQRT2;
}
