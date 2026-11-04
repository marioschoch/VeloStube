import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { closesAsLoop, resample, routeKind, type PlanarPoint } from '@/routes/geometry';
import { buildRoute } from '@/routes/pipeline';
import { processBuiltin } from '@/routes/builtin/load';
import type { BuiltinRouteData } from '@/routes/builtin/types';
import type { ProcessedRoute } from '@/routes/model';
import {
  analyseCourse,
  canonicalD,
  drawnAt,
  reversalBetween,
  uTurnPose,
  wantedChunks,
} from '@/world/retrace';

const E0 = 2_600_000;
const N0 = 1_200_000;

/** Processed route from planar points relative to (E0, N0), flat at 500 m. */
function routeFrom(pts: [number, number][]): ProcessedRoute {
  const planar: PlanarPoint[] = pts.map(([e, n]) => ({ e: E0 + e, n: N0 + n, ele: 500 }));
  const loop = closesAsLoop(planar);
  const rs = resample(planar, 10, loop);
  return buildRoute({
    id: 'test',
    name: 'test',
    d: rs.d,
    e: rs.e,
    n: rs.n,
    ele: rs.ele,
    step: rs.step,
    total: rs.total,
    loop,
    waypoints: [],
    source: 'synthetic',
  });
}

const line = (pts: [number, number][], step = 25): [number, number][] => {
  const out: [number, number][] = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const [a, b] = [pts[k]!, pts[k + 1]!];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let i = 0; i < n; i++) out.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
  }
  out.push(pts[pts.length - 1]!);
  return out;
};

const outward = line([
  [0, 0],
  [800, 0],
  [1200, 400],
]);
const outAndBack = routeFrom([...outward, ...[...outward].reverse().slice(1)]);

describe('loop or out-and-back', () => {
  it('a circuit is a loop, a there-and-back to the start is not', () => {
    const square = line([
      [0, 0],
      [500, 0],
      [500, 500],
      [0, 500],
      [0, 0],
    ]);
    const sq = routeFrom(square);
    expect(sq.meta.loop).toBe(true);
    expect(routeKind(sq)).toBe('loop');
    expect(outAndBack.meta.loop).toBe(false);
    expect(routeKind(outAndBack)).toBe('outAndBack');
    expect(routeKind(routeFrom(outward))).toBe('oneWay');
  });
});

describe('course layout', () => {
  const lay = analyseCourse(outAndBack);
  const half = outAndBack.meta.distanceM / 2;

  it('finds the U-turn and builds the road of the way back only once', () => {
    expect(lay.reversals).toHaveLength(1);
    expect(Math.abs(lay.reversals[0]! - half)).toBeLessThanOrEqual(lay.step); // the 10 m point at the tip
    expect(drawnAt(lay, 300)).toBe(true);
    expect(drawnAt(lay, half + 300)).toBe(false);
    const drawn = lay.drawn.reduce((s, x) => s + x, 0);
    // half the segments (± the one at the tip, which may be a zero-length joint)
    expect(Math.abs(drawn - (outAndBack.points.length - 1) / 2)).toBeLessThanOrEqual(1);
    // the way back rides on the road of the way out
    expect(canonicalD(lay, half + 400)).toBeCloseTo(half - 400, -1);
    expect(reversalBetween(lay, half - 20, half + 20)).toBe(lay.reversals[0]);
    expect(reversalBetween(lay, 0, half - 50)).toBeNull();
  });

  it('loads the chunks of the way out while riding back', () => {
    const count = Math.ceil(outAndBack.meta.distanceM / 500);
    const back = wantedChunks(lay, half + 600, 400, 500, count);
    const there = wantedChunks(lay, half - 600, 400, 500, count);
    expect(new Set(back)).toEqual(new Set(there));
    // nearest first
    expect(back[0]).toBe(Math.floor((half - 600) / 500));
  });

  it('keeps the two legs of a hairpin apart', () => {
    // switchback: up 300 m, 12 m across, back down — not a U-turn on the same road
    const hairpin = routeFrom(
      line(
        [
          [0, 0],
          [300, 0],
          [306, 6],
          [300, 12],
          [0, 12],
        ],
        5,
      ),
    );
    const l = analyseCourse(hairpin);
    expect(l.canon.every((c, i) => c === i)).toBe(true);
    expect(l.reversals).toHaveLength(0);
  });

  it('a lollipop shares only its stem', () => {
    const stem = line([
      [0, 0],
      [400, 0],
    ]);
    const loop = line([
      [400, 0],
      [700, 0],
      [700, 300],
      [400, 300],
      [400, 0],
    ]).slice(1);
    const r = routeFrom([...stem, ...loop, ...[...stem].reverse().slice(1)]);
    const l = analyseCourse(r);
    expect(r.meta.loop).toBe(false);
    expect(l.reversals).toHaveLength(0);
    expect(drawnAt(l, 200)).toBe(true); // stem out
    expect(drawnAt(l, 900)).toBe(true); // the loop
    expect(drawnAt(l, r.meta.distanceM - 200)).toBe(false); // stem back
  });
});

describe('U-turn pose', () => {
  it('joins the plain lane at its edges and turns the rider around in between', () => {
    const lane = 0.9;
    expect(uTurnPose(100, 90, lane, 1)).toBeNull();
    const a = 1.2 * Math.max(1, lane);
    const start = uTurnPose(100, 100 - a + 1e-6, lane, 1)!;
    expect(start.along).toBeCloseTo(-a, 3);
    expect(start.right).toBeCloseTo(lane, 3);
    expect(start.fwdAlong).toBeCloseTo(1, 3);
    const mid = uTurnPose(100, 100, lane, 1)!;
    expect(mid.along).toBeCloseTo(0, 6); // reaches the turning point
    expect(mid.right).toBeCloseTo(0, 6);
    expect(mid.fwdRight).toBeCloseTo(-1, 6); // turning left across the road
    const end = uTurnPose(100, 100 + a - 1e-6, lane, 1)!;
    expect(end.right).toBeCloseTo(-lane, 3); // the right lane of the way back
    expect(end.fwdAlong).toBeCloseTo(-1, 3);
    // riding the turn the other way round mirrors it
    const rev = uTurnPose(100, 100 + a - 1e-6, lane, -1)!;
    expect(rev.right).toBeCloseTo(lane, 3);
    expect(rev.fwdAlong).toBeCloseTo(1, 3);
  });
});

describe('built-in Nods – Chasseral – Nods', () => {
  const dir = join(process.cwd(), 'src', 'routes', 'builtin');
  const data = JSON.parse(readFileSync(join(dir, 'chasseral.route.json'), 'utf8')) as BuiltinRouteData;
  const route = processBuiltin(data);
  const lay = analyseCourse(route);

  it('turns around at the summit and rides the same road back down', () => {
    expect(routeKind(route)).toBe('outAndBack');
    expect(lay.reversals).toHaveLength(1);
    const top = route.points.reduce((h, p) => (p.y > h.y ? p : h));
    expect(Math.abs(lay.reversals[0]! - top.d)).toBeLessThan(150);
    const drawn = lay.drawn.reduce((s, x) => s + x, 0);
    expect(drawn / (route.points.length - 1)).toBeCloseTo(0.5, 2);
    // waypoints belong to the way up
    const summit = route.waypoints.find((w) => w.name === 'Chasseral')!;
    expect(summit.d).toBeLessThanOrEqual(lay.reversals[0]! + 1);
  });
});
