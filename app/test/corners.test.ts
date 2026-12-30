import { describe, expect, it } from 'vitest';
import { CornerSpeed } from '@/physics/corners';
import { steadyStateSpeed, stepSpeed } from '@/physics/rider';
import type { ProcessedRoute } from '@/routes/model';

/** 1 km straight, a bend of the given radius through 180°, 1 km back. */
function hairpin(radius: number, loop = false): ProcessedRoute {
  const pts: { x: number; z: number }[] = [];
  for (let s = 0; s < 1000; s += 10) pts.push({ x: s, z: 0 });
  const arc = Math.PI * radius;
  for (let s = 0; s < arc; s += 10) {
    const a = s / radius;
    pts.push({ x: 1000 + Math.sin(a) * radius, z: radius * (1 - Math.cos(a)) });
  }
  for (let s = 0; s <= 1000; s += 10) pts.push({ x: 1000 - s, z: 2 * radius });
  return {
    points: pts.map((p, i) => ({ ...p, d: i * 10, y: 500, grade: 0, lat: 0, lon: 0 })),
    meta: { loop, distanceM: (pts.length - 1) * 10 },
  } as unknown as ProcessedRoute;
}

describe('bends', () => {
  it('straights are free, bends are limited by lateral acceleration', () => {
    const c = new CornerSpeed(hairpin(40));
    expect(c.limit(300, 1)).toBe(Infinity);
    const v = c.limit(1060, 1);
    expect(v).toBeGreaterThan(11);
    expect(v).toBeLessThan(16);
    expect(c.limit(1060, 1, 1)).toBeLessThan(v);
  });

  it('the limit falls towards the bend at a rate the brakes can follow, in both directions', () => {
    const c = new CornerSpeed(hairpin(12));
    for (const [from, dir] of [
      [850, 1],
      [1190, -1],
    ] as const) {
      let v = 25;
      let d = from;
      for (let t = 0; t < 30 && (d - 1000) * dir < 20; t += 0.05) {
        const cut = v - c.limit(d, dir);
        if (cut > 0) v -= Math.min(cut, 4 * 0.05);
        d += v * 0.05 * dir;
        expect(v - c.limit(d, dir)).toBeLessThan(1.2);
      }
      expect(v).toBeLessThan(9);
      expect(v).toBeGreaterThanOrEqual(3.4);
    }
  });

  it('a jump between the ends of a loop is not a bend', () => {
    expect(new CornerSpeed(hairpin(300, true)).limit(5, 1)).toBeGreaterThan(20);
  });
});

describe('wind and inertia', () => {
  const rider = { massKg: 82.2, cda: 0.36 };
  const env = { gradePct: 0, altitudeM: 400 };
  it('headwind slows down, tailwind speeds up, by less than the wind itself', () => {
    const calm = steadyStateSpeed(200, rider, env);
    const head = steadyStateSpeed(200, rider, { ...env, headwindMps: 2 });
    const tail = steadyStateSpeed(200, rider, { ...env, headwindMps: -2 });
    expect(calm - head).toBeGreaterThan(0.8);
    expect(calm - head).toBeLessThan(2);
    expect(tail - calm).toBeGreaterThan(0.8);
    expect(tail - calm).toBeLessThan(2);
  });
  it('reaches the steady state', () => {
    let v = 0;
    for (let i = 0; i < 20 * 180; i++) v = stepSpeed(v, 200, 0.05, rider, env);
    expect(v).toBeCloseTo(steadyStateSpeed(200, rider, env), 1);
  });
});
