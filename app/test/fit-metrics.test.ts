import { describe, expect, it } from 'vitest';
import {
  bestAverage,
  elevationGain,
  intensityFactor,
  normalizedPower,
  summarize,
  timeInZones,
  tss,
  zoneOf,
} from '@/ride/metrics';
import { decodeFit, encodeRideFit } from '@/ride/fit';
import type { RideRecord, RideSample } from '@/ride/model';
import { steadyStateSpeed, stepSpeed } from '@/physics/rider';
import { resistanceForce } from '@/physics/rider';
import { ETA } from '@/physics/constants';

describe('NP / IF / TSS on known series', () => {
  it('constant power: NP = P, IF = P/FTP, 1 h at FTP = 100 TSS', () => {
    const p = Array(3600).fill(250);
    expect(normalizedPower(p)).toBeCloseTo(250, 6);
    expect(intensityFactor(250, 250)).toBe(1);
    expect(tss(3600, 250, 250)).toBeCloseTo(100, 6);
  });

  it('alternating 30-s blocks of 100/300 W: NP > average (4th-power weighting)', () => {
    const p: number[] = [];
    for (let i = 0; i < 40; i++) p.push(...Array(30).fill(i % 2 ? 300 : 100));
    // Rolling 30 s means ramp linearly 100↔300 → NP = (mean of x^4)^(1/4) over a triangle wave.
    let s = 0;
    let n = 0;
    for (let i = 29; i < p.length; i++) {
      const w = p.slice(i - 29, i + 1);
      s += (w.reduce((a, b) => a + b, 0) / 30) ** 4;
      n++;
    }
    expect(normalizedPower(p)).toBeCloseTo((s / n) ** 0.25, 6);
    expect(normalizedPower(p)).toBeGreaterThan(200);
  });

  it('30 min at 200 W with FTP 250 → IF 0.8, TSS 32', () => {
    const np = normalizedPower(Array(1800).fill(200));
    expect(tss(1800, np, 250)).toBeCloseTo(32, 6);
  });

  it('Coggan zones and power curve', () => {
    expect([100, 140, 200, 250, 280, 340, 400].map((w) => zoneOf(w, 250))).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(zoneOf(137.5, 250)).toBe(1); // exactly 55 % is still Z1
    expect(timeInZones([100, 100, 400], 250)).toEqual([2, 0, 0, 0, 0, 0, 1]);
    const series = [...Array(60).fill(100), ...Array(5).fill(900), ...Array(60).fill(100)];
    expect(bestAverage(series, 5)).toBe(900);
    expect(bestAverage(series, 60)).toBeCloseTo((5 * 900 + 55 * 100) / 60, 6);
    expect(bestAverage(series, 1200)).toBe(0);
  });

  it('elevation gain ignores sub-threshold noise', () => {
    expect(elevationGain([500, 500.1, 500, 500.1, 501, 502, 501.5, 503])).toBeCloseTo(3.5, 5); // 0.1 m jitter ignored, 0.5 m dip counted
  });
});

describe('rider physics (SPEC §6.1)', () => {
  const p = { massKg: 84, cda: 0.32 };
  it('steady-state speed matches the numeric solve of η·P = F(v)·v', () => {
    for (const [P, grade] of [
      [200, 0],
      [250, 5],
      [150, -2],
      [300, 8],
    ] as const) {
      const env = { gradePct: grade, altitudeM: 500 };
      const vSolve = steadyStateSpeed(P, p, env);
      expect(ETA * P).toBeCloseTo(resistanceForce(vSolve, p, env) * vSolve, 3);
      let v = 1;
      for (let i = 0; i < 20 * 600; i++) v = stepSpeed(v, P, 0.05, p, env);
      expect(v).toBeCloseTo(vSolve, 2);
    }
  });

  it('200 W on the flat at sea level is ~36 km/h for 84 kg / CdA 0.32', () => {
    const v = steadyStateSpeed(200, p, { gradePct: 0, altitudeM: 0 });
    expect(v * 3.6).toBeGreaterThan(33);
    expect(v * 3.6).toBeLessThan(38);
  });

  it('coasts to a stop uphill and accelerates downhill without power', () => {
    let v = 5;
    for (let i = 0; i < 20 * 30; i++) v = stepSpeed(v, 0, 0.05, p, { gradePct: 6, altitudeM: 0 });
    expect(v).toBe(0);
    v = 0;
    for (let i = 0; i < 20 * 60; i++) v = stepSpeed(v, 0, 0.05, p, { gradePct: -6, altitudeM: 0 });
    expect(v).toBeGreaterThan(10);
  });

  it('draft reduces aero drag → higher speed', () => {
    const solo = steadyStateSpeed(200, p, { gradePct: 0, altitudeM: 0 });
    const draft = steadyStateSpeed(200, p, { gradePct: 0, altitudeM: 0, draft: 0.3 });
    expect(draft).toBeGreaterThan(solo * 1.08);
  });
});

function fakeRide(n = 180): { ride: RideRecord; samples: RideSample[] } {
  const t0 = Date.UTC(2026, 10, 2, 17, 0, 0);
  const samples: RideSample[] = [];
  let dist = 0;
  for (let i = 0; i < n; i++) {
    const pause = i >= 90 ? 30_000 : 0; // 30 s pause in the middle
    const speed = 9;
    dist += speed;
    samples.push({
      t: t0 + i * 1000 + pause,
      el: i,
      power: 200 + (i % 10),
      cadence: 90,
      hr: 140,
      speed,
      dist,
      alt: 500 + i * 0.1,
      lat: 46.95 + i * 1e-5,
      lon: 7.44 + i * 1e-5,
      grade: 1,
      gear: 12,
      mode: 'vs',
      gSend: 2.5,
      pReq: 205,
    });
  }
  const summary = summarize(samples, 250);
  const ride: RideRecord = {
    id: 'ride-1',
    name: 'Test',
    startedAt: t0,
    endedAt: samples[samples.length - 1]!.t,
    laps: [
      {
        startT: t0,
        endT: samples[89]!.t,
        startDist: 0,
        endDist: samples[89]!.dist,
        startEl: 0,
        endEl: 90,
        trigger: 'manual',
      },
      {
        startT: samples[90]!.t,
        endT: samples[n - 1]!.t,
        startDist: samples[89]!.dist,
        endDist: dist,
        startEl: 90,
        endEl: n,
        trigger: 'session_end',
      },
    ],
    summary,
    strava: { state: 'none' },
    updatedAt: Date.now(),
  };
  return { ride, samples };
}

describe('FIT export round-trip (SDK Decoder)', () => {
  it('produces a valid activity file with development manufacturer and virtual_activity', () => {
    const { ride, samples } = fakeRide();
    const bytes = encodeRideFit(ride, samples);
    const fit = decodeFit(bytes);
    expect(fit.ok).toBe(true);
    expect(fit.errors).toEqual([]);
    const fileId = fit.messages.fileIdMesgs![0]!;
    expect(fileId.type).toBe('activity');
    expect(fileId.manufacturer).toBe('development');
    expect(fileId.manufacturer).not.toBe('garmin');
    const session = fit.messages.sessionMesgs![0]!;
    expect(session.sport).toBe('cycling');
    expect(session.subSport).toBe('virtualActivity');
    expect(session.normalizedPower).toBe(Math.round(ride.summary.np));
    expect(session.numLaps).toBe(2);
    expect(fit.messages.lapMesgs).toHaveLength(2);
    expect(fit.messages.activityMesgs).toHaveLength(1);
    const records = fit.messages.recordMesgs!;
    expect(records).toHaveLength(samples.length);
    expect(records[10]!.power).toBe(samples[10]!.power);
    expect(records[10]!.heartRate).toBe(140);
    expect(records[10]!.distance as number).toBeCloseTo(samples[10]!.dist, 1);
    expect(records[10]!.altitude as number).toBeCloseTo(samples[10]!.alt, 0);
    expect((records[10]!.positionLat as number) / (2 ** 31 / 180)).toBeCloseTo(samples[10]!.lat, 6);
    const dev = records[10]!.developerFields as Record<number, number>;
    expect(dev[0]).toBe(12);
    expect(dev[1]).toBeCloseTo(2.5, 4);
    expect(dev[2]).toBe(205);
    // pause → timer stop + start events
    const events = fit.messages.eventMesgs!;
    expect(events.filter((e) => e.eventType === 'start')).toHaveLength(2);
    const devInfo = fit.messages.deviceInfoMesgs![0]!;
    expect(devInfo.manufacturer).toBe('development');
  });
});
