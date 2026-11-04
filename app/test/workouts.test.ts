import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flatten, powerProfile, segmentWatts, totalDuration } from '@/workouts/flatten';
import type { Step, Workout } from '@/workouts/model';
import { FTP20_LABEL, WorkoutRunner } from '@/workouts/runner';
import { TEMPLATES } from '@/workouts/templates';
import { workoutStats } from '@/workouts/stats';
import { computeFtpProposal } from '@/workouts/ftpTest';
import { RideSession } from '@/ride/session';
import { FlatCourse } from '@/routes/course';
import { hub } from '@/devices/hub';
import { useSettings } from '@/store/settings';

const ftp = (pct: number) => ({ type: 'ftp' as const, pct });
const w = (watts: number) => ({ type: 'watts' as const, w: watts });
const wo = (steps: Step[], special?: Workout['special']): Workout => ({
  id: 'w',
  name: 'Test',
  tags: [],
  steps,
  updatedAt: 0,
  ...(special ? { special } : {}),
});

describe('flattening', () => {
  it('expands nested repeats in order with correct start times', () => {
    const steps: Step[] = [
      { kind: 'ramp', durationSec: 60, from: ftp(50), to: ftp(70) },
      {
        kind: 'repeat',
        times: 2,
        steps: [
          { kind: 'steady', durationSec: 30, target: ftp(100), label: 'on' },
          { kind: 'repeat', times: 2, steps: [{ kind: 'steady', durationSec: 10, target: w(100) }] },
        ],
      },
      { kind: 'free', durationSec: 20 },
    ];
    const segs = flatten(steps);
    expect(segs.map((s) => [s.start, s.durationSec, s.kind])).toEqual([
      [0, 60, 'ramp'],
      [60, 30, 'steady'],
      [90, 10, 'steady'],
      [100, 10, 'steady'],
      [110, 30, 'steady'],
      [140, 10, 'steady'],
      [150, 10, 'steady'],
      [160, 20, 'free'],
    ]);
    expect(totalDuration(steps)).toBe(180);
    expect(segs[1]!.rep).toEqual({ n: 1, of: 2 });
  });

  it('ramps interpolate between %FTP targets; fixed watts ignore FTP', () => {
    const [r, s] = flatten([
      { kind: 'ramp', durationSec: 100, from: ftp(50), to: ftp(100) },
      { kind: 'steady', durationSec: 10, target: w(321) },
    ]);
    expect(segmentWatts(r!, 0, 200)).toBe(100);
    expect(segmentWatts(r!, 50, 200)).toBe(150);
    expect(segmentWatts(r!, 100, 200)).toBe(200);
    expect(segmentWatts(s!, 105, 999)).toBe(321);
  });

  it('power profile has one value per second', () => {
    expect(powerProfile(TEMPLATES[2]!, 250)).toHaveLength(totalDuration(TEMPLATES[2]!.steps));
  });

  it('estimates TSS/IF (1 h at FTP = 100 TSS)', () => {
    const st = workoutStats([{ kind: 'steady', durationSec: 3600, target: ftp(100) }], 250);
    expect(st.tss).toBeCloseTo(100, 6);
    expect(st.if).toBeCloseTo(1, 6);
    const e = workoutStats(TEMPLATES.find((t) => t.id === 'tpl-endurance-60')!.steps, 250);
    expect(e.durationSec).toBe(3600);
    expect(e.if).toBeGreaterThan(0.6);
    expect(e.if).toBeLessThan(0.72);
  });

  it('templates exist as specified', () => {
    const names = TEMPLATES.map((t) => t.id);
    for (const id of [
      'tpl-ramp-test',
      'tpl-ftp20',
      'tpl-endurance-60',
      'tpl-sweetspot-3x12',
      'tpl-threshold-2x20',
      'tpl-vo2-5x3',
      'tpl-recovery-30',
      'tpl-openers',
    ]) {
      expect(names).toContain(id);
    }
    const ramp = flatten(TEMPLATES[0]!.steps);
    expect(ramp[0]).toMatchObject({ durationSec: 300, from: w(100) });
    expect(ramp[1]).toMatchObject({ durationSec: 60, from: w(100) });
    expect(ramp[2]).toMatchObject({ durationSec: 60, from: w(120) });
    const ftp20 = flatten(TEMPLATES[1]!.steps);
    expect(ftp20.slice(0, 8).reduce((s, x) => s + x.durationSec, 0)).toBe(20 * 60); // warm-up incl. 3×1' high cadence
    expect(ftp20.filter((s) => s.cadence === 110)).toHaveLength(3);
    const test = ftp20.find((s) => s.label === FTP20_LABEL)!;
    expect(test.kind).toBe('free');
    expect(test.durationSec).toBe(1200);
  });
});

describe('WorkoutRunner', () => {
  const ctx = { cadenceRpm: 90, powerW: 200, paused: false };

  it('updates the target every second and interpolates ramps', () => {
    const r = new WorkoutRunner(
      wo([{ kind: 'ramp', durationSec: 100, from: w(100), to: w(200) }]),
      () => 250,
    );
    const targets: number[] = [];
    for (let i = 0; i < 40; i++) targets.push(r.tick(0.25, ctx).targetW!);
    // ticks 1–3 are in second 0 → same target; tick 40 is at 10.0 s → target at 10.5 s = 110.5 → 111
    expect(new Set(targets.slice(0, 3)).size).toBe(1);
    expect(targets[3]).toBe(102);
    expect(targets[39]).toBe(111);
  });

  it('emits auto-laps at interval boundaries and finishes', () => {
    const r = new WorkoutRunner(
      wo([
        { kind: 'steady', durationSec: 2, target: w(100), label: 'A' },
        { kind: 'steady', durationSec: 2, target: w(200), label: 'B' },
      ]),
      () => 250,
    );
    const laps: string[] = [];
    let done = false;
    for (let i = 0; i < 50 && !done; i++) {
      const d = r.tick(0.1, ctx);
      if (d.lapLabel) laps.push(d.lapLabel);
      done = d.done;
    }
    expect(laps).toEqual(['B', 'Nach dem Workout']);
    expect(done).toBe(true);
    expect(r.view().doneReason).toBe('completed');
  });

  it('skip, extend +1 min, intensity and watt offsets', () => {
    const r = new WorkoutRunner(
      wo([
        { kind: 'steady', durationSec: 60, target: ftp(100) },
        { kind: 'steady', durationSec: 60, target: ftp(50) },
      ]),
      () => 200,
    );
    r.tick(1, ctx);
    r.extend();
    expect(r.segments[0]!.durationSec).toBe(120);
    expect(r.segments[1]!.start).toBe(120);
    r.adjustIntensity(+5);
    r.adjustWatts(-5);
    expect(r.tick(1, ctx).targetW).toBe(205); // 200 × 1.05 − 5
    r.skip();
    const d = r.tick(0.1, ctx);
    expect(d.lapLabel).toBeDefined();
    expect(d.targetW).toBe(100); // 100 × 1.05 − 5 = 100
  });

  it('ramp test ends when cadence < 50 rpm for 5 s (after the warm-up)', () => {
    const r = new WorkoutRunner(TEMPLATES[0]!, () => 250);
    for (let i = 0; i < 10 * 20; i++) r.tick(0.1, { ...ctx, cadenceRpm: 40 }); // during warm-up: ignored
    expect(r.done).toBe(false);
    r.skip();
    r.tick(0.1, ctx);
    for (let i = 0; i < 49; i++) r.tick(0.1, { ...ctx, cadenceRpm: 45 });
    expect(r.done).toBe(false);
    r.tick(0.2, { ...ctx, cadenceRpm: 45 });
    expect(r.done).toBe(true);
    expect(r.view().doneReason).toBe('ramp-cadence');
  });

  it('forces VS + flat grade in the 20-min FTP test block', () => {
    const r = new WorkoutRunner(TEMPLATES[1]!, () => 250);
    for (let i = 0; i < 20 && r.currentSegment?.label !== FTP20_LABEL; i++) {
      r.skip();
      r.tick(0.01, ctx);
    }
    const d = r.tick(0.1, ctx);
    expect(r.currentSegment?.label).toBe(FTP20_LABEL);
    expect(d.forceVs).toBe(true);
    expect(d.flatGrade).toBe(true);
    expect(d.targetW).toBeNull();
  });
});

describe('ramp test in a session → FTP proposal', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-02T17:00:00Z'));
    await useSettings.getState().update({ autoPause: false, ftp: 250 });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('rider follows ERG until exhaustion; proposal = 0.75 × best 1-min power', () => {
    const runner = new WorkoutRunner(TEMPLATES[0]!, () => 250);
    let cad = 90;
    let power = 100;
    vi.spyOn(hub, 'live').mockImplementation(() => ({
      t: Date.now(),
      powerW: power,
      cadenceRpm: cad,
      hrBpm: 150,
      speedKmh: 30,
    }));
    const s = new RideSession({ course: new FlatCourse(), mode: 'erg', workout: runner, manualClock: true });
    let now = 0;
    s.start(0);
    // rider produces the ERG target until 300 W, then cadence collapses
    while (!runner.done && now < 30 * 60 * 1000) {
      now += 50;
      vi.setSystemTime(Date.now() + 50);
      const tgt = runner.view().targetW ?? 100;
      power = tgt;
      if (tgt > 300) {
        cad = 30;
        power = 120;
      }
      s.tick(now);
    }
    expect(runner.done).toBe(true);
    expect(runner.view().doneReason).toBe('ramp-cadence');
    const p = computeFtpProposal(
      TEMPLATES[0]!,
      s.recorder.samples,
      s.recorder.laps,
      runner.view().doneReason,
    )!;
    expect(p.kind).toBe('ramp-test');
    // best 1-min ≈ the 300 W step (a full minute) → FTP ≈ 225 W
    expect(p.basisWatts).toBeGreaterThanOrEqual(295);
    expect(p.basisWatts).toBeLessThanOrEqual(305);
    expect(p.proposedFtp).toBe(Math.round(0.75 * p.basisWatts));
    expect(s.recorder.laps.some((l) => l.trigger === 'interval')).toBe(true);
  });

  it('20-min test proposal = 0.95 × average of the 20-min block', () => {
    const t0 = Date.now();
    const samples = Array.from({ length: 1500 }, (_, i) => ({
      t: t0 + i * 1000,
      el: i,
      power: i >= 200 && i < 1400 ? 280 : 150,
      cadence: 90,
      hr: 150,
      speed: 9,
      dist: i * 9,
      alt: 500,
      lat: 0,
      lon: 0,
      grade: 0,
      gear: 10,
      mode: 'vs' as const,
    }));
    const laps = [
      {
        startT: t0 + 200_000,
        endT: t0 + 1_399_000,
        startDist: 0,
        endDist: 0,
        startEl: 200,
        endEl: 1400,
        trigger: 'interval' as const,
        label: FTP20_LABEL,
      },
    ];
    const p = computeFtpProposal(TEMPLATES[1]!, samples, laps, 'completed')!;
    expect(p.basisWatts).toBeCloseTo(280, 6);
    expect(p.proposedFtp).toBe(266);
    // A block shorter than 19 min doesn't count.
    const short = [{ ...laps[0]!, endEl: 200 + 18 * 60 }];
    expect(computeFtpProposal(TEMPLATES[1]!, samples, short, 'manual')).toBeNull();
  });

  it('an aborted ramp test yields no FTP', () => {
    const t0 = Date.now();
    const samples = Array.from({ length: 400 }, (_, i) => ({
      t: t0 + i * 1000,
      el: i,
      power: 200,
      cadence: 90,
      hr: 150,
      speed: 9,
      dist: i * 9,
      alt: 500,
      lat: 0,
      lon: 0,
      grade: 0,
      gear: 10,
      mode: 'erg' as const,
    }));
    expect(computeFtpProposal(TEMPLATES[0]!, samples, [], 'manual')).toBeNull();
    expect(computeFtpProposal(TEMPLATES[0]!, samples, [], null)).toBeNull();
    expect(computeFtpProposal(TEMPLATES[0]!, samples, [], 'ramp-cadence')!.proposedFtp).toBe(150);
  });
});
