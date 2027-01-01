/**
 * Conversion between the three things a brake can be told: power (ERG), slope (SIM) and resistance level.
 * A trainer usually knows only some of them; with these a workout or a hill works on any controllable trainer.
 */
import { G } from '@/physics/constants';
import { BIKE } from '@/physics/bike';
import { speedFromCadence } from '@/physics/vs';
import type { SimParams } from './types';

/** What the rider does right now. */
export interface Feedback {
  powerW: number;
  cadenceRpm: number;
  speedKmh: number;
}

/**
 * Gear assumed when the bike has none of its own or reports no usable speed: 90 rpm ≈ 27 km/h, so riding on the
 * flat takes an easy 110 W.
 */
export const DEFAULT_RATIO = 2.4;
export const MIN_TARGET_W = 20;
const MAX_TARGET_W = 1500;

/** Speed the slope refers to (m/s): measured when it is a gear a bike can have, else cadence × default gear. */
export function roadSpeed(f: Feedback, trustSpeed: boolean): number {
  const measured = f.speedKmh / 3.6;
  if (f.cadenceRpm <= 0) return trustSpeed ? measured : 0;
  const perRatio = speedFromCadence(f.cadenceRpm, 1, BIKE.wheelCircumferenceM);
  const ratio = measured / perRatio;
  return trustSpeed && ratio > 0.6 && ratio < 5.5 ? measured : perRatio * DEFAULT_RATIO;
}

/** Force of a simulated slope at speed v (N). */
export function simForce(p: SimParams, massKg: number, v: number): number {
  const theta = Math.atan(p.gradePct / 100);
  const air = v + p.windMps;
  return massKg * G * (Math.sin(theta) + p.crr * Math.cos(theta)) + p.cwKgPerM * air * Math.abs(air);
}

/** Power a slope takes at speed v. Downhill it ends at a light load: trainers can't push. */
export function powerForSim(p: SimParams, massKg: number, v: number): number {
  return Math.min(MAX_TARGET_W, Math.max(MIN_TARGET_W, simForce(p, massKg, v) * v));
}

/**
 * Finds the slope at which a slope-only trainer takes the wanted power. Starts from the road formula and corrects
 * with the measured power, since the trainer's own mass and losses are unknown.
 */
export class GradeForPower {
  /** Correction learned from the measured power (% slope). */
  private bias = 0;
  private sent: SimParams | null = null;
  private expected = 0;

  next(targetW: number, f: Feedback, massKg: number, v: number): SimParams {
    const base = { crr: 0.004, cwKgPerM: 0.2, windMps: 0 };
    if (v < 1.5) return { ...base, gradePct: 0 }; // (almost) standing: easy to start
    if (this.sent && f.powerW > 20) {
      const missing = (this.expected - f.powerW) / v; // N the trainer brakes less than assumed
      this.bias += 0.3 * ((missing / (massKg * G)) * 100);
      this.bias = Math.max(-8, Math.min(8, this.bias));
    }
    const flat = simForce({ ...base, gradePct: 0 }, massKg, v);
    const gradePct = Math.max(-8, Math.min(20, ((targetW / v - flat) / (massKg * G)) * 100 + this.bias));
    this.sent = { ...base, gradePct: Math.round(gradePct * 10) / 10 };
    this.expected = targetW;
    return this.sent;
  }

  reset(): void {
    this.sent = null;
  }
}

/** Resistance a brake still has at level 0, as a share of the range. */
const LEVEL_OFFSET = 0.1;
/** Force at the pedals ∝ k·(level + offset). First guess: 80 W at 85 rpm on a quarter of the range. */
const K_START = 80 / 85 / (0.25 + LEVEL_OFFSET);

/**
 * Finds the resistance level at which the brake takes the wanted power at the current cadence. Every brake has
 * its own curve, so the strength is learned from the measured power while riding.
 */
export class LevelForPower {
  private k = K_START;
  private level: number | null = null;
  private lastTarget = 0;
  private settled = 0;

  /** One step per second. Returns the level 0…1. */
  next(targetW: number, f: Feedback): number {
    const cad = f.cadenceRpm;
    if (cad < 30) {
      // Standing or starting: light enough to get going, never a wall.
      this.level = Math.min(this.level ?? 0.15, 0.3);
      this.settled = 0;
      return this.level;
    }
    const jump = Math.abs(targetW - this.lastTarget) > 0.1 * Math.max(50, this.lastTarget);
    this.lastTarget = targetW;
    if (this.level !== null && f.powerW > 20 && this.settled >= 2) {
      const measured = f.powerW / cad / (this.level + LEVEL_OFFSET);
      this.k += 0.5 * (measured - this.k);
    }
    const want = Math.max(0, Math.min(1, targetW / cad / this.k - LEVEL_OFFSET));
    const from = this.level ?? want;
    // Jump on a new target, otherwise creep: cadence and power are noisy.
    const next = jump ? want : from + 0.5 * (want - from);
    if (Math.abs(next - from) > 0.1) this.settled = 0;
    else this.settled++;
    this.level = Math.max(0, Math.min(1, next));
    return this.level;
  }

  reset(): void {
    this.level = null;
    this.settled = 0;
  }
}
