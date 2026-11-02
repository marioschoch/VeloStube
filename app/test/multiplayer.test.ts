import { describe, expect, it } from 'vitest';
import {
  absoluteDistance,
  ClockSync,
  estimateDistance,
  laneFor,
  LANES,
  RemoteTrack,
  SNAP_M,
} from '@/multiplayer/interpolation';

describe('remote rider interpolation (SPEC §12.3)', () => {
  it('dead-reckons d + v·(now − tSample), capped', () => {
    expect(estimateDistance(100, 10, 1000, 1500)).toBeCloseTo(105, 10);
    expect(estimateDistance(100, 10, 1000, 900)).toBe(100); // sample from the "future" (clock skew)
    expect(estimateDistance(100, 10, 0, 60_000)).toBe(130); // max 3 s ahead
  });

  it('chases a moving target smoothly without overshoot, snaps on large errors', () => {
    const tr = new RemoteTrack();
    expect(tr.update(50, 0.05)).toBe(50); // first sample: snap
    let target = 50;
    let maxLag = 0;
    let prev = tr.pos;
    for (let i = 0; i < 200; i++) {
      target += 10 * 0.05; // 10 m/s
      const p = tr.update(target, 0.05, 10);
      expect(p).toBeGreaterThanOrEqual(prev - 1e-9); // monotonic: never runs backwards
      expect(p).toBeLessThanOrEqual(target + 1e-6); // critically damped (exact): no overshoot
      maxLag = Math.max(maxLag, target - p);
      prev = p;
    }
    // velocity feed-forward: no steady-state lag (a plain spring would trail by 2v/ω ≈ 6.7 m)
    expect(Math.abs(target - tr.pos)).toBeLessThan(0.05);
    expect(maxLag).toBeLessThan(SNAP_M);
    // error > 20 m → snap exactly onto the estimate
    const jumpTo = tr.pos + 25;
    expect(tr.update(jumpTo, 0.05, 10)).toBe(jumpTo);
    expect(tr.vel).toBe(10);
    // error < 20 m → smooth (does not jump all the way)
    const near = tr.pos + 15;
    expect(tr.update(near, 0.05)).toBeLessThan(near);
  });

  it('smooths a correction (new sample 5 m ahead) instead of jumping', () => {
    const tr = new RemoteTrack();
    tr.update(0, 0.05, 10);
    const p1 = tr.update(5.5, 0.05, 10); // estimate jumped by 5 m (late packet)
    expect(p1).toBeGreaterThan(0.5);
    expect(p1).toBeLessThan(5.5);
    let p = p1;
    for (let i = 0; i < 40; i++) p = tr.update(5.5 + (i + 1) * 0.5, 0.05, 10);
    expect(Math.abs(p - (5.5 + 40 * 0.5))).toBeLessThan(0.3);
  });

  it('converges onto a stationary target', () => {
    const tr = new RemoteTrack();
    tr.update(0, 0.05);
    for (let i = 0; i < 100; i++) tr.update(10, 0.05);
    expect(tr.pos).toBeCloseTo(10, 2);
  });

  it('lap-continuous distances on loops', () => {
    expect(absoluteDistance(1, 500, 12000)).toBe(500);
    expect(absoluteDistance(3, 500, 12000)).toBe(24500);
    expect(absoluteDistance(2, 500, null)).toBe(500);
  });

  it('assigns distinct lanes deterministically', () => {
    const ids = ['c', 'a', 'b'];
    const lanes = ids.map((id) => laneFor(id, ids));
    expect(new Set(lanes).size).toBe(3);
    expect(laneFor('a', ids)).toBe(LANES[0]);
    for (const l of lanes) expect(Math.abs(l)).toBeLessThan(2.5);
  });
});

describe('clock sync', () => {
  it('estimates the offset from the lowest-RTT ping', () => {
    const c = new ClockSync();
    // server is 5000 ms ahead; asymmetric slow ping first
    c.add(1000, 6000 + 300, 1000 + 400);
    c.add(2000, 7000 + 20, 2000 + 40);
    expect(c.rtt).toBe(40);
    expect(c.offset).toBeCloseTo(5000, 0);
    expect(c.serverNow(10_000)).toBeCloseTo(15_000, 0);
  });
});
