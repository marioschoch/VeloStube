/**
 * How fast a bend can be ridden (SPEC §6.1). Riders lean: the lateral acceleration v²·κ stays below what tyres and
 * nerves allow. The model brakes in time for the next bend and never otherwise touches the speed.
 */
import type { ProcessedRoute } from '@/routes/model';

/** Lateral acceleration a good rider uses (m/s²): dry road, wet road. */
const LATERAL_DRY = 4.6;
const LATERAL_WET = 3.2;
/** Braking (m/s²): comfortable planning value, and the most the brakes give. */
const BRAKE_PLAN = 2.4;
export const BRAKE_MAX = 4;
/** Nobody has to crawl because of a kink in a GPS track; a U-turn is ridden slower. */
const V_MIN = 5;
const V_UTURN = 3.5;
/** Bends are judged this far ahead (m): enough to brake from 90 km/h. */
const LOOK_M = 170;

export class CornerSpeed {
  /** Curvature (1/m) at every route point. */
  private readonly k: Float32Array;
  private readonly step: number;

  constructor(private readonly route: ProcessedRoute) {
    const p = route.points;
    const n = p.length;
    const loop = route.meta.loop;
    this.step = n > 1 ? p[1]!.d - p[0]!.d : 10;
    this.k = new Float32Array(n);
    // Chords of about 20 m on both sides: long enough to average out GPS jitter, short enough for hairpins.
    const w = Math.max(1, Math.round(20 / this.step));
    const at = (i: number) => (loop ? p[((i % n) + n) % n]! : p[i]);
    for (let i = 0; i < n; i++) {
      const a = at(i - w);
      const b = p[i]!;
      const c = at(i + w);
      if (!a || !c) continue;
      const ux = b.x - a.x;
      const uz = b.z - a.z;
      const vx = c.x - b.x;
      const vz = c.z - b.z;
      const lu = Math.hypot(ux, uz);
      const lv = Math.hypot(vx, vz);
      const span = w * this.step;
      // a gap in the track (or the seam of a loop that isn't one) says nothing about bends
      if (lu < 1 || lv < 1 || lu > 2 * span || lv > 2 * span) continue;
      const turn = Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz));
      this.k[i] = turn / span;
    }
  }

  /** Highest sensible speed (m/s) at course distance d when riding in direction `dir`, next bends included. */
  limit(d: number, dir: 1 | -1, wet = 0): number {
    const n = this.k.length;
    const lateral = LATERAL_DRY + (LATERAL_WET - LATERAL_DRY) * wet;
    let best = Infinity;
    const i0 = Math.round(d / this.step);
    const count = Math.ceil(LOOK_M / this.step);
    for (let j = 0; j <= count; j++) {
      let i = i0 + j * dir;
      if (this.route.meta.loop) i = ((i % n) + n) % n;
      else if (i < 0 || i >= n) break;
      const k = this.k[i]!;
      if (k < 0.004) continue;
      const v = Math.max(k > 0.12 ? V_UTURN : V_MIN, Math.sqrt(lateral / k));
      const dist = Math.max(0, (i0 + j * dir) * this.step * dir - d * dir);
      best = Math.min(best, Math.sqrt(v * v + 2 * BRAKE_PLAN * dist));
    }
    return best;
  }
}
