import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hub } from '@/devices/hub';
import { RideSession } from '@/ride/session';
import { elevationGain, isJump, riddenAltitudes, summarize } from '@/ride/metrics';
import { decodeFit, encodeRideFit } from '@/ride/fit';
import type { RideRecord } from '@/ride/model';
import { lapLength, RouteCourse } from '@/routes/course';
import { BUILTIN_ROUTES, loadBuiltinRoute } from '@/routes/builtin/load';
import { routeKind } from '@/routes/geometry';
import type { ProcessedRoute } from '@/routes/model';
import { useSettings } from '@/store/settings';

const live = { powerW: 250, cadenceRpm: 90, hrBpm: 130, speedKmh: 30 };

beforeEach(async () => {
  vi.useFakeTimers({
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });
  vi.setSystemTime(new Date('2026-11-02T17:00:00Z'));
  vi.spyOn(hub, 'live').mockImplementation(() => ({ t: Date.now(), ...live }));
  await useSettings.getState().update({ autoPause: true, ftp: 250, riderWeightKg: 75 });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** One way, steadily downhill from 800 m: every climb in the record can only come from the portal. */
function downhill(portal: boolean): ProcessedRoute {
  const lengthM = 3000;
  const points = [];
  for (let d = 0; d <= lengthM; d += 10)
    points.push({
      d, x: 2_600_000 + d, y: 800 - d * 0.02, z: 1_200_000, grade: -2, lat: 46.95, lon: 7.44 + d / 76_000,
    }); // prettier-ignore
  return {
    id: 'portal-test',
    points,
    climbs: [],
    waypoints: [],
    meta: {
      name: 'Portal', distanceM: lengthM, ascentM: 0, loop: false, ...(portal ? { portal: true } : {}),
      elevationSource: 'synthetic', originE: 2_600_000, originN: 1_200_000, createdAt: 0,
    },
    updatedAt: 0,
  }; // prettier-ignore
}

function ride(route: ProcessedRoute, seconds: number): RideSession {
  const s = new RideSession({ course: new RouteCourse(route), mode: 'sim', manualClock: true });
  let now = 0;
  s.start(0);
  for (let i = 0; i < seconds * 20; i++) {
    now += 50;
    vi.setSystemTime(Date.now() + 50);
    s.tick(now);
  }
  return s;
}

describe('portal at the end of a one-way route', () => {
  it('puts the rider back at the start in the next lap, at the same speed', () => {
    const s = ride(downhill(true), 400);
    expect(s.routeFinished).toBe(false);
    expect(s.routeLap).toBeGreaterThanOrEqual(2);
    expect(s.v).toBeGreaterThan(8);
    expect(s.distanceM).toBeCloseTo((s.routeLap - 1) * 3000 + s.courseD, 3);
    expect(s.recorder.laps.map((l) => l.trigger)).toContain('route');
  });

  it('a one-way route without a portal still ends at its finish', () => {
    const s = ride(downhill(false), 400);
    expect(s.routeFinished).toBe(true);
    expect(s.courseD).toBe(3000);
    expect(s.routeLap).toBe(1);
  });

  it('the jump counts neither as climbing nor as distance, in the summary and in the FIT file', () => {
    const s = ride(downhill(true), 400);
    const samples = s.recorder.samples;
    expect(elevationGain(samples.map((x) => x.alt))).toBeGreaterThan(50); // the jump is in the raw altitudes
    expect(samples.filter((x, i) => i > 0 && isJump(samples[i - 1]!, x)).length).toBe(s.routeLap - 1);
    const sum = summarize(samples, 250);
    expect(sum.elevationGainM).toBe(0);
    expect(sum.distanceM).toBeCloseTo(s.distanceM, -1);
    expect(Math.max(...riddenAltitudes(samples))).toBeLessThanOrEqual(800);
    const record = {
      id: 'r', name: 'r', startedAt: samples[0]!.t, endedAt: samples.at(-1)!.t, routeId: 'portal-test',
      laps: s.recorder.laps, summary: sum, mode: 'sim', updatedAt: 0,
    } as unknown as RideRecord; // prettier-ignore
    const fit = decodeFit(encodeRideFit(record, samples)).messages as unknown as Record<
      string,
      { totalAscent?: number }[]
    >;
    for (const lap of fit.lapMesgs!) expect(lap.totalAscent ?? 0).toBe(0);
  });

  it('distances of a group go on through the portal', () => {
    expect(lapLength(new RouteCourse(downhill(true)))).toBe(3000);
    expect(lapLength(new RouteCourse(downhill(false)))).toBeNull();
  });
});

describe('the built-in routes', () => {
  const EXPECTED: Record<string, ['loop' | 'portal' | 'outAndBack', number, number]> = {
    'builtin-zugersee': ['loop', 36.4, 230],
    'builtin-chasseral': ['outAndBack', 21.4, 725],
    'builtin-zuerich-wm': ['loop', 26.9, 475],
    'builtin-lavaux': ['loop', 23.3, 314],
    'builtin-lugano-morcote': ['loop', 25.3, 389],
    'builtin-lac-de-joux': ['loop', 21.8, 143],
    'builtin-albis-buchenegg': ['loop', 23.7, 618],
    'builtin-appenzell': ['loop', 31.1, 554],
    'builtin-bruenig': ['portal', 30.9, 656],
    'builtin-oberalp': ['portal', 32.4, 631],
    'builtin-weissenstein-balmberg': ['loop', 34.3, 1275],
    'builtin-grosse-scheidegg': ['portal', 28.5, 1384],
  };

  it('are all listed', () => {
    expect(BUILTIN_ROUTES.map((r) => r.id)).toEqual(Object.keys(EXPECTED));
  });

  it.each(Object.entries(EXPECTED))('%s: kind, length, climbing, and no wall or hole in the road', async (id, [kind, km, up]) => {
    const r = (await loadBuiltinRoute(id))!;
    expect(routeKind(r)).toBe(kind);
    expect(Math.abs(r.meta.distanceM / 1000 - km)).toBeLessThan(0.3);
    expect(Math.abs(r.meta.ascentM - up)).toBeLessThan(Math.max(10, up * 0.03));
    // real Jura ramps reach 20 %; tunnels and bridges must not show up as anything steeper
    const steepest = Math.max(...r.points.map((p) => Math.abs(p.grade)));
    expect(steepest).toBeLessThan(21);
    expect(r.waypoints.length).toBeGreaterThanOrEqual(2);
    expect(r.waypoints.map((w) => w.d)).toEqual(r.waypoints.map((w) => w.d).sort((a, b) => a - b));
  }); // prettier-ignore
});
