/** Where buildings stand, so that nothing is ever placed inside or against a wall. */
import { inClearing, type Clearing } from './landmarks/types';
import type { Building } from './terrain/data';

const BUCKET = 60;

export class Obstacles {
  private readonly buckets = new Map<string, Building[]>();

  constructor(
    buildings: readonly Building[],
    private readonly clearings: readonly Clearing[] = [],
  ) {
    for (const b of buildings) {
      let e0 = Infinity;
      let e1 = -Infinity;
      let n0 = Infinity;
      let n1 = -Infinity;
      for (let k = 0; k < b.pts.length; k += 2) {
        e0 = Math.min(e0, b.pts[k]!);
        e1 = Math.max(e1, b.pts[k]!);
        n0 = Math.min(n0, b.pts[k + 1]!);
        n1 = Math.max(n1, b.pts[k + 1]!);
      }
      // widest margin anyone asks for
      const m = 8;
      for (let i = Math.floor((e0 - m) / BUCKET); i <= Math.floor((e1 + m) / BUCKET); i++)
        for (let j = Math.floor((n0 - m) / BUCKET); j <= Math.floor((n1 + m) / BUCKET); j++) {
          const k = `${i},${j}`;
          const list = this.buckets.get(k);
          if (list) list.push(b);
          else this.buckets.set(k, [b]);
        }
    }
  }

  /** Whether (e, n) is at a landmark, inside a building or closer than `margin` (≤ 8 m) to one. */
  blocked(e: number, n: number, margin: number): boolean {
    if (inClearing(this.clearings, e, n)) return true;
    const list = this.buckets.get(`${Math.floor(e / BUCKET)},${Math.floor(n / BUCKET)}`);
    if (!list) return false;
    return list.some((b) => hits(b.pts, e, n, margin));
  }
}

function hits(p: Float64Array, e: number, n: number, margin: number): boolean {
  let inside = false;
  const N = p.length / 2;
  for (let i = 0, j = N - 1; i < N; j = i++) {
    const ax = p[j * 2]!;
    const ay = p[j * 2 + 1]!;
    const bx = p[i * 2]!;
    const by = p[i * 2 + 1]!;
    if (by > n !== ay > n && e < ((ax - bx) * (n - by)) / (ay - by) + bx) inside = !inside;
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((e - ax) * dx + (n - ay) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(e - ax - dx * t, n - ay - dy * t) < margin) return true;
  }
  return inside;
}
