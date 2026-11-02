/**
 * Remote rider display (SPEC §12.3): estimate = d + v·(now − tSample) (server clock, offset-corrected);
 * the rendered position chases the estimate with critically damped smoothing; snap if the error is > 20 m.
 */
export const SNAP_M = 20;
export const OMEGA = 3; // rad/s: ~1 s settle

export class RemoteTrack {
  /** Rendered absolute distance (lap-continuous, m). */
  pos = 0;
  vel = 0;
  private init = false;

  /** Advance toward `target` (absolute distance) with critically damped spring dynamics. */
  update(target: number, dtSec: number): number {
    if (!this.init || Math.abs(target - this.pos) > SNAP_M) {
      this.pos = target;
      this.vel = 0;
      this.init = true;
      return this.pos;
    }
    // Semi-implicit Euler on x'' = ω²(t − x) − 2ω x' (sub-stepped for stability).
    const n = Math.max(1, Math.ceil(dtSec / 0.02));
    const h = dtSec / n;
    for (let i = 0; i < n; i++) {
      const acc = OMEGA * OMEGA * (target - this.pos) - 2 * OMEGA * this.vel;
      this.vel += acc * h;
      this.pos += this.vel * h;
    }
    return this.pos;
  }
}

/** Dead-reckoned absolute distance of a remote rider at server time `serverNow`. */
export function estimateDistance(
  d: number,
  v: number,
  tSample: number,
  serverNow: number,
  maxAheadSec = 3,
): number {
  const dt = Math.max(0, Math.min(maxAheadSec, (serverNow - tSample) / 1000));
  return d + v * dt;
}

/** Lap-continuous distance on a loop of length L. */
export function absoluteDistance(lap: number, d: number, loopLength: number | null): number {
  return loopLength ? (Math.max(1, lap) - 1) * loopLength + d : d;
}

/** Lateral lane offsets so avatars don't overlap (m, + = right). */
export const LANES = [0.9, -0.4, 1.9, -1.4, 0.2, 1.4, -0.9, 2.2, -1.9, 0.5];

export function laneFor(id: string, allIds: string[]): number {
  const sorted = [...allIds].sort();
  return LANES[Math.max(0, sorted.indexOf(id)) % LANES.length]!;
}

/** NTP-style clock offset from a ping/pong; keep the lowest-RTT sample. */
export class ClockSync {
  offset = 0;
  rtt = Infinity;
  private samples: { offset: number; rtt: number }[] = [];

  add(tClientSent: number, tServer: number, tClientRecv: number): void {
    const rtt = tClientRecv - tClientSent;
    const offset = tServer - (tClientSent + rtt / 2);
    this.samples.push({ offset, rtt });
    if (this.samples.length > 8) this.samples.shift();
    const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    this.offset = best.offset;
    this.rtt = best.rtt;
  }

  serverNow(local = Date.now()): number {
    return local + this.offset;
  }
}
