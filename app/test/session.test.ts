import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hub } from '@/devices/hub';
import { db } from '@/db/db';
import { RideSession } from '@/ride/session';
import {
  finishRide,
  getRecoverable,
  saveRecovered,
  startRide,
  getSession,
  simulateReloadForTests,
} from '@/ride/manager';
import { decodeFit } from '@/ride/fit';
import { FlatCourse, RouteCourse } from '@/routes/course';
import type { ProcessedRoute } from '@/routes/model';
import { useSettings } from '@/store/settings';
import { steadyStateSpeed } from '@/physics/rider';
import { BIKE } from '@/physics/bike';

let live = { powerW: 200, cadenceRpm: 90, hrBpm: 130, speedKmh: 30 };

beforeEach(async () => {
  vi.useFakeTimers({
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });
  vi.setSystemTime(new Date('2026-11-02T17:00:00Z'));
  vi.spyOn(hub, 'live').mockImplementation(() => ({ t: Date.now(), ...live }));
  live = { powerW: 200, cadenceRpm: 90, hrBpm: 130, speedKmh: 30 };
  await db.rides.clear();
  await db.rideData.clear();
  await db.activeRide.clear();
  await useSettings.getState().update({ autoPause: true, ftp: 250, riderWeightKg: 75 });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Advance wall clock and session clock together at 20 Hz. */
function run(s: RideSession, seconds: number, t0: { now: number }) {
  for (let i = 0; i < seconds * 20; i++) {
    t0.now += 50;
    vi.setSystemTime(Date.now() + 50);
    s.tick(t0.now);
  }
}

function loopRoute(lengthM: number): ProcessedRoute {
  const pts = [];
  for (let d = 0; d <= lengthM; d += 10) {
    pts.push({ d, x: 2600000 + d, y: 500, z: 1200000, grade: 0, lat: 46.95, lon: 7.44 + d / 76000 });
  }
  return {
    id: 'loop-test',
    points: pts,
    climbs: [],
    waypoints: [],
    meta: {
      name: 'Testschlaufe',
      distanceM: lengthM,
      ascentM: 0,
      loop: true,
      elevationSource: 'synthetic',
      originE: 2600000,
      originN: 1200000,
      createdAt: 0,
    },
    updatedAt: 0,
  };
}

describe('RideSession', () => {
  it('records 1 sample per moving second; speed converges to the physics steady state', () => {
    const s = new RideSession({ course: new FlatCourse(), mode: 'sim', manualClock: true });
    const clock = { now: 0 };
    s.start(0);
    run(s, 120, clock);
    expect(s.recorder.samples).toHaveLength(120);
    const vSs = steadyStateSpeed(
      200,
      { massKg: 75 + BIKE.massKg, cda: BIKE.cda },
      { gradePct: 0, altitudeM: 500 },
    );
    expect(s.v).toBeCloseTo(vSs, 1);
    const last = s.recorder.samples.at(-1)!;
    expect(last).toMatchObject({ power: 200, cadence: 90, hr: 130, el: 120, mode: 'sim' });
    expect(last.dist).toBeCloseTo(s.distanceM, 0);
  });

  it('auto-pauses after 3 s of zero power and cadence, and resumes on pedalling', () => {
    const s = new RideSession({ course: new FlatCourse(), mode: 'sim', manualClock: true });
    const clock = { now: 0 };
    s.start(0);
    run(s, 10, clock);
    live = { powerW: 0, cadenceRpm: 0, hrBpm: 120, speedKmh: 0 };
    run(s, 2.5, clock);
    expect(s.status).toBe('running');
    run(s, 1, clock);
    expect(s.status).toBe('paused');
    expect(s.pauseReason).toBe('auto');
    const n = s.recorder.samples.length;
    run(s, 20, clock);
    expect(s.recorder.samples.length).toBe(n);
    live = { powerW: 180, cadenceRpm: 85, hrBpm: 125, speedKmh: 28 };
    run(s, 1, clock);
    expect(s.status).toBe('running');
  });

  it('manual pause stays paused even with power', () => {
    const s = new RideSession({ course: new FlatCourse(), mode: 'sim', manualClock: true });
    const clock = { now: 0 };
    s.start(0);
    run(s, 2, clock);
    s.togglePause();
    run(s, 5, clock);
    expect(s.status).toBe('paused');
    s.togglePause();
    expect(s.status).toBe('running');
  });

  it('counts route laps on loops and supports manual laps', () => {
    const s = new RideSession({ course: new RouteCourse(loopRoute(300)), mode: 'sim', manualClock: true });
    const clock = { now: 0 };
    s.start(0);
    run(s, 30, clock);
    s.manualLap();
    run(s, 60, clock);
    expect(s.routeLap).toBeGreaterThanOrEqual(3);
    const triggers = s.recorder.laps.map((l) => l.trigger);
    expect(triggers).toContain('manual');
    expect(triggers).toContain('route');
  });

  it('finish saves summary + valid FIT and clears the crash snapshot', async () => {
    const s = startRide({ mode: 'sim' });
    expect(getSession()).toBe(s);
    // drive the real timer-based session with fake timers
    await vi.advanceTimersByTimeAsync(65_000);
    const ride = await finishRide();
    expect(ride).not.toBeNull();
    expect(ride!.summary.durationSec).toBeGreaterThanOrEqual(60);
    expect(ride!.summary.avgPower).toBeCloseTo(200, 0);
    const data = await db.rideData.get(ride!.id);
    expect(data?.samples.length).toBe(ride!.summary.durationSec);
    const fit = decodeFit(data!.fit!);
    expect(fit.ok).toBe(true);
    expect(fit.messages.recordMesgs!.length).toBe(data!.samples.length);
    expect(await db.activeRide.get('active')).toBeUndefined();
  });

  it('crash safety: snapshot every 10 s, offered on reload, resumable or savable', async () => {
    startRide({ mode: 'sim' });
    await vi.advanceTimersByTimeAsync(25_000);
    // simulate a crash: the session is gone but the snapshot remains
    const snap = await db.activeRide.get('active');
    expect(snap).toBeDefined();
    expect(snap!.samples.length).toBeGreaterThanOrEqual(19);
    // pretend a reload: no current session
    simulateReloadForTests();
    const rec = await getRecoverable();
    expect(rec?.rideId).toBe(snap!.rideId);
    const resumed = new RideSession({
      course: new FlatCourse(),
      mode: 'sim',
      resume: rec!,
      manualClock: true,
    });
    expect(resumed.id).toBe(snap!.rideId);
    expect(resumed.distanceM).toBeCloseTo(snap!.samples.at(-1)!.dist, 3);
    expect(resumed.recorder.samples.length).toBe(snap!.samples.length);
    const saved = await saveRecovered(rec!);
    expect(saved.summary.durationSec).toBe(snap!.samples.length);
    expect(await db.activeRide.get('active')).toBeUndefined();
  });
});
