/**
 * Training metrics on 1 Hz power series (SPEC §10.2).
 * NP: 30 s rolling mean → 4th power → mean → 4th root. IF = NP/FTP. TSS = s·NP·IF/(FTP·3600)·100.
 */
import type { RideSample, RideSummary } from './model';

export function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

/** Rolling mean with a window of `w` samples; output[i] is the mean of xs[i-w+1..i] (only for i ≥ w-1). */
export function rollingMean(xs: number[], w: number): number[] {
  if (xs.length < w || w <= 0) return [];
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < xs.length; i++) {
    sum += xs[i]!;
    if (i >= w) sum -= xs[i - w]!;
    if (i >= w - 1) out.push(sum / w);
  }
  return out;
}

export function normalizedPower(power: number[]): number {
  if (power.length === 0) return 0;
  const r = rollingMean(power, 30);
  // For rides shorter than 30 s, fall back to the plain mean.
  if (r.length === 0) return mean(power);
  let s = 0;
  for (const x of r) s += x ** 4;
  return (s / r.length) ** 0.25;
}

export function intensityFactor(np: number, ftp: number): number {
  return ftp > 0 ? np / ftp : 0;
}

export function tss(durationSec: number, np: number, ftp: number): number {
  if (ftp <= 0) return 0;
  const ifac = np / ftp;
  return ((durationSec * np * ifac) / (ftp * 3600)) * 100;
}

/** Best average power over a window (s). 0 if the ride is shorter. */
export function bestAverage(power: number[], windowSec: number): number {
  const r = rollingMean(power, windowSec);
  let best = 0;
  for (const x of r) if (x > best) best = x;
  return best;
}

/** Coggan power zones, inclusive upper bounds as fractions of FTP: Z1 ≤55 %, Z2 ≤75, Z3 ≤90, Z4 ≤105, Z5 ≤120, Z6 ≤150, Z7 above. */
export const COGGAN_UPPER = [0.55, 0.75, 0.9, 1.05, 1.2, 1.5] as const;

export function zoneOf(watts: number, ftp: number): number {
  const f = ftp > 0 ? watts / ftp : 0;
  for (let z = 0; z < COGGAN_UPPER.length; z++) if (f <= COGGAN_UPPER[z]!) return z + 1;
  return 7;
}

export function timeInZones(power: number[], ftp: number): number[] {
  const out = [0, 0, 0, 0, 0, 0, 0];
  for (const p of power) out[zoneOf(p, ftp) - 1]!++;
  return out;
}

export function elevationGain(alts: number[], hysteresisM = 0.2): number {
  if (alts.length < 2) return 0;
  let gain = 0;
  let ref = alts[0]!;
  for (let i = 1; i < alts.length; i++) {
    const a = alts[i]!;
    if (a - ref >= hysteresisM) {
      gain += a - ref;
      ref = a;
    } else if (ref - a >= hysteresisM) {
      ref = a;
    }
  }
  return gain;
}

/** A rider moves at most this far (m) between two samples; anything more is a jump (portal, resumed elsewhere). */
const MAX_SAMPLE_STEP_M = 300;

/** True if the rider did not ride from `a` to `b` but was put there: through the portal back to the start. */
export function isJump(a: RideSample, b: RideSample): boolean {
  const dy = (b.lat - a.lat) * 111_200;
  const dx = (b.lon - a.lon) * 111_200 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy) > MAX_SAMPLE_STEP_M + Math.max(0, b.dist - a.dist);
}

/** Altitudes as ridden: after a jump the rest is shifted, so the jump itself is neither climb nor descent. */
export function riddenAltitudes(samples: RideSample[]): number[] {
  let shift = 0;
  return samples.map((s, i) => {
    const prev = samples[i - 1];
    if (prev && isJump(prev, s)) shift += prev.alt - s.alt;
    return s.alt + shift;
  });
}

export const BEST_WINDOWS = [5, 60, 300, 1200] as const;

export function summarize(samples: RideSample[], ftp: number, elapsedSec?: number): RideSummary {
  const power = samples.map((s) => s.power);
  const hr = samples.map((s) => s.hr).filter((h) => h > 0);
  const cad = samples.map((s) => s.cadence).filter((c) => c > 0);
  const durationSec = samples.length; // 1 Hz, moving time only
  const np = normalizedPower(power);
  const first = samples[0];
  const last = samples[samples.length - 1];
  return {
    durationSec,
    elapsedSec: elapsedSec ?? (first && last ? Math.round((last.t - first.t) / 1000) + 1 : 0),
    // Samples carry the cumulative ride distance (starting at 0, also across resumes).
    distanceM: last?.dist ?? 0,
    elevationGainM: elevationGain(riddenAltitudes(samples)),
    avgPower: mean(power),
    maxPower: power.reduce((m, p) => Math.max(m, p), 0),
    np,
    if: intensityFactor(np, ftp),
    tss: tss(durationSec, np, ftp),
    avgHr: mean(hr),
    maxHr: hr.reduce((m, h) => Math.max(m, h), 0),
    avgCadence: mean(cad),
    kj: power.reduce((s, p) => s + p, 0) / 1000,
    ftp,
    zones: timeInZones(power, ftp),
    bests: BEST_WINDOWS.map((sec) => ({ sec, watts: bestAverage(power, sec) })),
  };
}
