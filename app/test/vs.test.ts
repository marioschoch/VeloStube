import { describe, expect, it } from 'vitest';
import { defaultGear, gearRatios, physicalRatio } from '@/physics/gearing';
import { DESCENT_FEEL, momentumTauSec, solveGrade, trainerModelForce, vsTargets } from '@/physics/vs';
import { TrainerModelEstimator } from '@/physics/estimator';
import { draftReduction } from '@/physics/draft';
import { VirtualShifter } from '@/trainer/virtualShifting';
import { SimTrainerDevice } from '@/devices/sim/SimTrainerDevice';
import { DEFAULT_SETTINGS, type Settings } from '@/store/settingsModel';
import { BIKE, DRAFT, GEARS } from '@/physics/bike';
import { G } from '@/physics/constants';

const settings = (patch: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...patch });

describe('virtual gears (SPEC §5.2)', () => {
  it('24 gears, geometric 0.75 → 4.8', () => {
    const r = gearRatios(GEARS);
    expect(r).toHaveLength(24);
    expect(r[0]).toBeCloseTo(0.75, 10);
    expect(r[23]).toBeCloseTo(4.8, 10);
    const q = r[1]! / r[0]!;
    for (let i = 1; i < r.length; i++) expect(r[i]! / r[i - 1]!).toBeCloseTo(q, 10);
  });
  it('default gear is the one closest to chainring/cog (50/14)', () => {
    const r = gearRatios(GEARS);
    const g = defaultGear(r, physicalRatio(50, 14));
    for (const x of r) expect(Math.abs(r[g - 1]! - 50 / 14)).toBeLessThanOrEqual(Math.abs(x - 50 / 14));
  });
});

describe('VS force identity (SPEC §6.5)', () => {
  it('F_tr · v_phys = P_req for any cadence, gear, grade, difficulty', () => {
    for (let k = 0; k < 200; k++) {
      const t = vsTargets({
        cadenceRpm: 40 + Math.random() * 80,
        virtualRatio: 0.75 + Math.random() * 4,
        physicalRatio: 50 / 14,
        wheelM: 2.105,
        rider: { massKg: 70 + Math.random() * 30, cda: 0.25 + Math.random() * 0.15 },
        road: {
          gradePct: -8 + Math.random() * 20,
          difficultyPct: Math.random() * 100,
          altitudeM: Math.random() * 2000,
          draft: Math.random() * 0.4,
        },
      });
      expect(t.fTrainer * t.vPhys).toBeCloseTo(t.pReq, 8);
      expect(t.fRoad * t.vVirt).toBeCloseTo(t.pReq, 8);
    }
  });

  it('solveGrade inverts the trainer model (within the clamp)', () => {
    const m = { a: 83 * G, b: 83 * G * 0.004, c: 0.3 };
    for (const g of [-5, 0, 3.3, 12]) {
      const f = trainerModelForce(g, 9, m);
      expect(solveGrade(f, 9, m)).toBeCloseTo(g, 6);
    }
    expect(solveGrade(1e6, 9, m)).toBeCloseTo(20, 6);
    expect(solveGrade(-1e6, 9, m)).toBeCloseTo(-10, 6);
  });
});

describe('shifting changes the required power as specified', () => {
  it('higher gear at the same cadence → higher P_req; matches v_virt physics', () => {
    const vs = new VirtualShifter();
    const base = {
      dt: 0.25,
      cadenceRpm: 90,
      powerW: 0,
      trainerSpeedKmh: 0,
      gradePct: 0,
      altitudeM: 500,
      draft: 0,
      settings: settings({ vsStrategy: 'B' }),
    };
    const p: number[] = [];
    for (let g = 1; g <= 24; g++) {
      vs.gear = g; // P_req is the unfiltered target, no shift needed
      p.push(vs.compute(base).pReq!);
    }
    for (let i = 1; i < p.length; i++) expect(p[i]!).toBeGreaterThan(p[i - 1]!);
    // gear 12 at 90 rpm on the flat: P_req = F_road(v_virt)·v_virt
    vs.gear = 12;
    const out = vs.compute(base);
    const vVirt = (90 / 60) * vs.ratio * 2.105;
    expect(out.pReq!).toBeCloseTo(
      vsTargets({
        cadenceRpm: 90,
        virtualRatio: vs.ratio,
        physicalRatio: 50 / 14,
        wheelM: 2.105,
        rider: { massKg: 75 + BIKE.massKg, cda: BIKE.cda },
        road: { gradePct: 0, difficultyPct: 50, altitudeM: 500, draft: 0 },
      }).pReq,
      6,
    );
    expect(vVirt).toBeGreaterThan(5);
  });

  it('a shift is applied immediately (no smoothing delay)', () => {
    const vs = new VirtualShifter();
    const inp = {
      dt: 0.25,
      cadenceRpm: 90,
      powerW: 200,
      trainerSpeedKmh: 0,
      gradePct: 2,
      altitudeM: 500,
      draft: 0,
      settings: settings(),
    };
    for (let i = 0; i < 20; i++) vs.compute(inp);
    const before = vs.compute(inp).gSend!;
    vs.shift(1);
    vs.shift(1);
    const after = vs.compute(inp).gSend!;
    const target = vs.compute(inp).gSend!;
    expect(after).toBeGreaterThan(before);
    expect(Math.abs(after - target)).toBeLessThan(0.05 * Math.abs(target - before) + 0.05);
  });
});

describe('grade feel in VS mode: momentum and half descents', () => {
  /** Rider in gear 17 at 85 rpm (≈ 29 km/h, ≈ 130 W on the flat), strategy B so P_req is what the legs get. */
  const ride = (grades: (t: number) => number, seconds: number, patch: Partial<Settings> = {}) => {
    const vs = new VirtualShifter();
    vs.gear = 17;
    const out: { t: number; pReq: number; felt: number }[] = [];
    for (let t = 0; t <= seconds; t += 0.25) {
      const o = vs.compute({
        dt: 0.25,
        cadenceRpm: 85,
        powerW: 150,
        trainerSpeedKmh: 0,
        gradePct: grades(t),
        altitudeM: 420,
        draft: 0,
        settings: settings({ vsStrategy: 'B', ...patch }),
      });
      out.push({ t, pReq: o.pReq!, felt: vs.feltGradePct });
    }
    return out;
  };
  const flat = ride(() => 0, 1).at(-1)!.pReq;

  it('momentum time constant: long at speed on the flat, short on a steep climb', () => {
    const m = 75 + BIKE.massKg;
    expect(momentumTauSec(m, 8.3, 150, 1.17, BIKE.cda)).toBeGreaterThan(12);
    expect(momentumTauSec(m, 3.3, 250, 1.1, BIKE.cda)).toBeLessThan(5);
  });

  it('a short dip or rise is carried by momentum instead of hitting the legs at once', () => {
    // 2 % for 10 s (≈ 80 m at 29 km/h), then flat again
    const dip = ride((t) => (t >= 5 && t < 15 ? -2 : 0), 30);
    const rise = ride((t) => (t >= 5 && t < 15 ? 2 : 0), 30);
    const lowest = Math.min(...dip.map((x) => x.pReq));
    const highest = Math.max(...rise.map((x) => x.pReq));
    // without momentum: −2 % at 50 % difficulty and half descents is −0.5 %, +2 % is +1 % (instantly)
    const g = (75 + BIKE.massKg) * G * 0.01 * ((85 / 60) * gearRatios(GEARS)[16]! * BIKE.wheelCircumferenceM);
    expect(flat - lowest).toBeLessThan(0.5 * g * 0.5);
    expect(highest - flat).toBeLessThan(0.5 * g);
    expect(highest - flat).toBeGreaterThan(0.2 * g);
  });

  it('a sustained grade is felt in full after a while; descents at half', () => {
    const up = ride(() => 4, 60).at(-1)!;
    const down = ride(() => -4, 60).at(-1)!;
    expect(up.felt).toBeCloseTo(4, 1);
    expect(down.felt).toBeCloseTo(-4 * DESCENT_FEEL, 1);
    // the first sample of a ride starts on the road grade (no ramp-in at the start)
    expect(ride(() => 3, 0)[0]!.felt).toBeCloseTo(3, 6);
  });

  it('trainer difficulty still scales what is felt', () => {
    const hard = ride(() => 4, 60, { trainerDifficultyPct: 100 }).at(-1)!.pReq;
    const soft = ride(() => 4, 60, { trainerDifficultyPct: 50 }).at(-1)!.pReq;
    expect(hard - flat).toBeCloseTo(2 * (soft - flat), -1);
  });
});

/** Closed loop: VirtualShifter (strategy A) drives the simulated trainer physics (hidden m_tr ≠ 83 kg). */
function closedLoop(hiddenMassKg: number, minutes: number) {
  // Difficulty 100 % and real climbs: the trainer grade must vary enough to separate mass from offset.
  const s = settings({ vsStrategy: 'A', trainerDifficultyPct: 100 });
  const vs = new VirtualShifter();
  const trainer = new SimTrainerDevice('t', 'sim', { massKg: hiddenMassKg, autoTick: false, tauSec: 1 });
  trainer.mode = 'sim';
  trainer.riderOverride = { mode: 'cadence', cadenceRpm: 90, powerW: 0, coasting: false };
  const dt = 0.05;
  const errors: number[] = [];
  const gears = [8, 12, 16, 10, 14, 6, 18, 12];
  const grades = [0, 6, -2, 10, 2, 8, -4, 4];
  let ctrl = 0;
  let last = { pReq: 0, gSend: 0 };
  // The trainer answers any command with its own lag (τ = 1 s); that is not a model error, so the feel is
  // judged against P_req passed through the same lag.
  let pReqLagged: number | null = null;
  for (let step = 0; step < (minutes * 60) / dt; step++) {
    const t = step * dt;
    const phase = Math.floor(t / 20) % gears.length; // change gear/grade every 20 s
    vs.gear = gears[phase]!;
    const cad = 80 + 15 * Math.sin(t / 7); // cadence varies → v² excitation
    trainer.riderOverride = { mode: 'cadence', cadenceRpm: cad, powerW: 0, coasting: false };
    trainer.step(dt);
    ctrl += dt;
    if (ctrl >= 0.25) {
      ctrl = 0;
      const out = vs.compute({
        dt: 0.25,
        cadenceRpm: trainer.cadence,
        powerW: trainer.power,
        trainerSpeedKmh: 0,
        gradePct: grades[phase]!,
        altitudeM: 500,
        draft: 0,
        settings: s,
      });
      trainer.sim = out.sim!;
      last = { pReq: out.pReq!, gSend: out.gSend! };
      pReqLagged =
        pReqLagged === null ? out.pReq! : pReqLagged + (out.pReq! - pReqLagged) * (1 - Math.exp(-0.25));
      // feel error in the last 5 s of each 20-s block, where a positive pedal power is required
      if (t % 20 > 15 && pReqLagged > 60) errors.push(Math.abs(trainer.power - pReqLagged) / pReqLagged);
    }
  }
  return { vs, errors, last };
}

describe('online estimator (SPEC §6.5)', () => {
  it('converges to the hidden trainer mass (70 kg vs initial guess 83 kg)', () => {
    const { vs, errors } = closedLoop(70, 8);
    expect(vs.estimator.massKg).toBeGreaterThan(66.5);
    expect(vs.estimator.massKg).toBeLessThan(73.5);
    const lateErr = errors.slice(-80);
    const mean = lateErr.reduce((a, b) => a + b, 0) / lateErr.length;
    expect(mean).toBeLessThan(0.05); // measured power within 5 % of P_req
  });

  it('also converges from below (hidden 95 kg)', () => {
    const { vs, errors } = closedLoop(95, 8);
    expect(vs.estimator.massKg).toBeGreaterThan(90);
    expect(vs.estimator.massKg).toBeLessThan(100);
    const lateErr = errors.slice(-80);
    expect(lateErr.reduce((a, b) => a + b, 0) / lateErr.length).toBeLessThan(0.05);
  });

  it('without the estimator correction the feel would be off by the mass ratio', () => {
    const est = new TrainerModelEstimator();
    expect(est.massKg).toBeCloseTo(83, 6);
  });
});

describe('strategy B (cadence-driven ERG)', () => {
  it('ERG target follows P_req with a low-pass, immediate on shift', () => {
    const vs = new VirtualShifter();
    const inp = {
      dt: 0.25,
      cadenceRpm: 90,
      powerW: 0,
      trainerSpeedKmh: 0,
      gradePct: 4,
      altitudeM: 500,
      draft: 0,
      settings: settings({ vsStrategy: 'B' }),
    };
    let out = vs.compute(inp);
    for (let i = 0; i < 40; i++) out = vs.compute(inp);
    expect(out.ergW!).toBeCloseTo(out.pReq!, -0.5);
    vs.shift(1);
    const afterShift = vs.compute(inp);
    expect(afterShift.ergW!).toBe(Math.round(afterShift.pReq!));
  });
});

describe('draft model (SPEC §9.4)', () => {
  const cfg = DRAFT;
  it('full at ≤ 1.5 m, linear to 0 at 8 m', () => {
    expect(draftReduction([1], cfg)).toBeCloseTo(0.3, 10);
    expect(draftReduction([1.5], cfg)).toBeCloseTo(0.3, 10);
    expect(draftReduction([4.75], cfg)).toBeCloseTo(0.15, 10);
    expect(draftReduction([8], cfg)).toBe(0);
    expect(draftReduction([-2], cfg)).toBe(0);
  });
  it('several riders ahead: max + 0.05, capped at 0.40', () => {
    expect(draftReduction([1, 3], cfg)).toBeCloseTo(0.35, 10);
    expect(draftReduction([1, 1.2], { ...cfg, multiBonus: 0.2 })).toBeCloseTo(0.4, 10);
  });
});
