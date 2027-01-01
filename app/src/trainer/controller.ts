import { isSpeedTrusted, pickWay, type ControlPreference, type Way } from './ways';
import { GradeForPower, LevelForPower, powerForSim, roadSpeed, type Feedback } from './translate';
import type { AnyTrainer, SimParams } from './types';

export type ControlCommand =
  { type: 'erg'; watts: number } | { type: 'sim'; params: SimParams } | { type: 'none' };

/** Time between two steps of a converted command (the brake and the rider need to settle). */
export const TRANSLATE_INTERVAL_MS = 1000;
const POWER_SMOOTHING = 0.5;

/**
 * Keeps the desired trainer command and applies it with change detection.
 * Rate limiting and coalescing happen in the trainer's write queue (SPEC §4.1).
 * After a reconnect the last command is re-applied (the trainer re-requests control in its setup).
 *
 * A trainer that can't do what is wanted gets the nearest thing it can (trainer/translate.ts), adjusted once a
 * second from the measured power and cadence.
 */
export class TrainerController {
  private trainer: AnyTrainer | null = null;
  private desired: ControlCommand = { type: 'none' };
  private lastSentErg: number | null = null;
  private lastSentSim: SimParams | null = null;
  private unsubs: (() => void)[] = [];
  private lastStepAt = 0;
  private smoothW: number | null = null;
  private readonly grade = new GradeForPower();
  private readonly levels = new LevelForPower();
  private own: Feedback = { powerW: 0, cadenceRpm: 0, speedKmh: 0 };
  /** Commands actually handed to the trainer (debug overlay / tests). */
  sent = 0;
  /** Rider + bike, for converting slopes. */
  massKg = 82;
  /** The rider may restrict what is used, for trainers that claim more than they can do. */
  preference: () => ControlPreference = () => 'auto';
  /** Merged live values (a power meter or cadence sensor may be better than the trainer's own). */
  feedback: (() => Feedback) | null = null;

  attach(trainer: AnyTrainer | null): void {
    for (const u of this.unsubs) u();
    this.unsubs = [];
    this.trainer = trainer;
    this.resetSent();
    this.own = { powerW: 0, cadenceRpm: 0, speedKmh: 0 };
    if (!trainer) return;
    this.unsubs.push(
      trainer.onConnectionChange((connected) => {
        if (connected) this.reapply();
        else this.resetSent();
      }),
      trainer.onData((d) => {
        this.own = {
          powerW: d.powerW ?? 0,
          cadenceRpm: d.cadenceRpm ?? 0,
          speedKmh: d.speedKmh ?? 0,
        };
        this.step();
      }),
    );
    if (trainer.onCapsChange) this.unsubs.push(trainer.onCapsChange(() => this.reapply()));
    if (trainer.connected) this.reapply();
  }

  get current(): ControlCommand {
    return this.desired;
  }

  get attached(): AnyTrainer | null {
    return this.trainer;
  }

  /** How the current trainer is driven for a kind of command; null = its brake can't be controlled. */
  wayFor(type: 'erg' | 'sim'): Way | null {
    return this.trainer ? pickWay(type, this.trainer.caps, this.preference()) : null;
  }

  /** True when a target power reaches the brake more directly than a slope (virtual gears use this). */
  get prefersPower(): boolean {
    return !!this.trainer && this.wayFor('sim') !== 'sim';
  }

  setErg(watts: number): void {
    const w = Math.max(0, Math.round(watts));
    this.desired = { type: 'erg', watts: w };
    this.lastSentSim = null;
    if (this.lastSentErg === w) return;
    this.push();
  }

  setSim(params: SimParams): void {
    this.desired = { type: 'sim', params };
    this.lastSentErg = null;
    const l = this.lastSentSim;
    if (
      l &&
      Math.abs(l.gradePct - params.gradePct) < 0.01 &&
      Math.abs(l.crr - params.crr) < 0.00005 &&
      Math.abs(l.cwKgPerM - params.cwKgPerM) < 0.005 &&
      Math.abs(l.windMps - params.windMps) < 0.001
    ) {
      return;
    }
    this.push();
  }

  clear(): void {
    this.desired = { type: 'none' };
  }

  reapply(): void {
    this.resetSent();
    this.push();
  }

  private resetSent(): void {
    this.lastSentErg = null;
    this.lastSentSim = null;
    this.lastStepAt = 0;
    this.smoothW = null;
    this.grade.reset();
    this.levels.reset();
  }

  private push(): void {
    const t = this.trainer;
    const d = this.desired;
    if (!t || !t.connected || d.type === 'none') return;
    const way = this.wayFor(d.type);
    if (d.type === 'erg' && way === 'erg') {
      this.lastSentErg = d.watts;
      this.sendErg(t, d.watts);
    } else if (d.type === 'sim' && way === 'sim') {
      this.lastSentSim = d.params;
      this.sent++;
      void t.setSim(d.params);
    } else if (way) this.step();
  }

  private sendErg(t: AnyTrainer, watts: number): void {
    const r = t.caps.powerRange;
    this.sent++;
    void t.setErg(r ? Math.max(r[0], Math.min(r[1], watts)) : watts);
  }

  /** One step of a converted command. Called on every command and every data packet, acts once a second. */
  private step(): void {
    const t = this.trainer;
    const d = this.desired;
    if (!t || !t.connected || d.type === 'none') return;
    const way = this.wayFor(d.type);
    if (!way || way === d.type) return;
    const now = Date.now();
    if (now - this.lastStepAt < TRANSLATE_INTERVAL_MS) return;
    this.lastStepAt = now;

    const f = this.feedback?.() ?? this.own;
    const v = roadSpeed(f, isSpeedTrusted(t.caps));
    let watts: number;
    if (d.type === 'erg') watts = d.watts;
    else {
      const w = powerForSim(d.params, this.massKg, v);
      this.smoothW = this.smoothW === null ? w : this.smoothW + POWER_SMOOTHING * (w - this.smoothW);
      watts = Math.round(this.smoothW);
    }
    if (way === 'erg') this.sendErg(t, watts);
    else if (way === 'sim') {
      this.sent++;
      void t.setSim(this.grade.next(watts, f, this.massKg, v));
    } else {
      this.sent++;
      void t.setLevel?.(this.levels.next(watts, f));
    }
  }
}
