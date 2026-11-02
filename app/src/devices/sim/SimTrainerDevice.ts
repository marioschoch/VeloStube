/**
 * Simulated smart trainer (SPEC §15) exposed as a fake BLE device speaking real FTMS bytes
 * (+ a Cycling Power service with crank data for the cadence fallback).
 *
 * Hidden physics: in SIM mode the trainer applies F = m_tr·g·(sin θ + crr·cos θ) + cw·(v+w)·|v+w|
 * at flywheel speed v = cadence/60 · r_p · C, with a configurable hidden mass `m_tr`.
 * Power follows its target with a first-order lag (τ ≈ 1 s).
 */
import { UUID } from '@/ble/uuids';
import { G } from '@/physics/constants';
import { encodeCyclingPower } from '../cps/protocol';
import {
  decodeControlCommand,
  encodeControlResponse,
  encodeFeature,
  encodeIndoorBikeData,
  encodePowerRange,
  FTMS_OP,
  FTMS_RESULT,
} from '../ftms/protocol';
import type { SimParams } from '@/trainer/types';
import { FakeDevice, type FakeCharacteristic } from './fakeGatt';
import { simRider, type SimRiderState } from './simRider';

export interface SimTrainerConfig {
  /** Hidden trainer-internal mass for the sim model (kg). Our estimator does not know this. */
  massKg: number;
  tauSec: number;
  chainring: number;
  cog: number;
  wheelM: number;
  /** Include cadence in Indoor Bike Data (false → app must use CPS crank data). */
  ibdCadence: boolean;
  /** Notification period (ms). */
  notifyMs: number;
  /** Physics step when auto-ticking (ms). */
  tickMs: number;
  /** Disable timers (tests drive `step()` manually). */
  autoTick: boolean;
  /** Require Request Control before accepting commands (real FTMS behaviour). */
  requireControl: boolean;
}

export const DEFAULT_SIM_TRAINER: SimTrainerConfig = {
  massKg: 78,
  tauSec: 1,
  chainring: 50,
  cog: 14,
  wheelM: 2.105,
  ibdCadence: true,
  notifyMs: 250,
  tickMs: 50,
  autoTick: true,
  requireControl: true,
};

export type SimTrainerMode = 'none' | 'erg' | 'sim';

export class SimTrainerDevice extends FakeDevice {
  cfg: SimTrainerConfig;
  mode: SimTrainerMode = 'none';
  ergTarget = 0;
  sim: SimParams = { gradePct: 0, crr: 0.004, cwKgPerM: 0.51, windMps: 0 };
  controlled = false;
  /** Lagged measured power (W). */
  power = 0;
  cadence = 0;
  speedMps = 0;
  distanceM = 0;
  private crankRevs = 0;
  private lastCrankEventTicks = 0;
  private crankRevsInt = 0;
  private elapsedSec = 0;
  private ibd!: FakeCharacteristic;
  private cp!: FakeCharacteristic;
  private status!: FakeCharacteristic;
  private cpsMeas!: FakeCharacteristic;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private notifyTimer: ReturnType<typeof setInterval> | null = null;
  /** Rider override for tests (otherwise the global simRider). */
  riderOverride: SimRiderState | null = null;
  /** Commands received (decoded) — for tests and the sim panel. */
  readonly commands: { t: number; cmd: ReturnType<typeof decodeControlCommand> }[] = [];

  constructor(id = 'sim-trainer', name = 'SIM KICKR CORE', cfg: Partial<SimTrainerConfig> = {}) {
    super(id, name);
    this.cfg = { ...DEFAULT_SIM_TRAINER, ...cfg };
    this.build();
    this.onConnect = () => this.startTimers();
    this.onDisconnect = () => {
      this.stopTimers();
      this.controlled = false;
    };
  }

  get physicalRatio(): number {
    return this.cfg.chainring / this.cfg.cog;
  }

  private build(): void {
    const ftms = this.addService(UUID.FTMS);
    const feature = encodeFeature({
      machine: (1 << 1) | (1 << 14) | (1 << 10), // cadence, power, heart rate supported
      target: (1 << 3) | (1 << 13) | (1 << 2), // power, simulation, resistance
    });
    ftms.addChar(UUID.FTMS_FEATURE, { props: { read: true }, onRead: () => feature });
    this.ibd = ftms.addChar(UUID.FTMS_INDOOR_BIKE_DATA, { props: { notify: true } });
    ftms.addChar(UUID.FTMS_SUPPORTED_POWER_RANGE, {
      props: { read: true },
      onRead: () => encodePowerRange(0, 2000, 1),
    });
    this.cp = ftms.addChar(UUID.FTMS_CONTROL_POINT, {
      props: { write: true, indicate: true },
      onWrite: (bytes) => this.onControl(bytes),
    });
    this.status = ftms.addChar(UUID.FTMS_STATUS, { props: { notify: true } });

    const cps = this.addService(UUID.CPS);
    this.cpsMeas = cps.addChar(UUID.CPS_MEASUREMENT, { props: { notify: true } });
    cps.addChar(UUID.CPS_FEATURE, { props: { read: true }, onRead: () => Uint8Array.of(0x08, 0, 0, 0) });

    const dis = this.addService(UUID.DIS);
    const enc = new TextEncoder();
    dis.addChar(UUID.MANUFACTURER_NAME, {
      props: { read: true },
      onRead: () => enc.encode('Swizt Simulator'),
    });
    dis.addChar(UUID.FIRMWARE_REVISION, { props: { read: true }, onRead: () => enc.encode('sim-1.0') });
  }

  private rider(): SimRiderState {
    return this.riderOverride ?? simRider.state;
  }

  private onControl(bytes: Uint8Array): void {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const cmd = decodeControlCommand(dv);
    this.commands.push({ t: Date.now(), cmd });
    if (this.commands.length > 1000) this.commands.splice(0, 500);
    const op = bytes[0] ?? 0xff;
    let result: number = FTMS_RESULT.SUCCESS;
    if (cmd.op === 'requestControl') {
      this.controlled = true;
    } else if (this.cfg.requireControl && !this.controlled) {
      result = FTMS_RESULT.CONTROL_NOT_PERMITTED;
    } else {
      switch (cmd.op) {
        case 'setTargetPower':
          this.mode = 'erg';
          this.ergTarget = Math.max(0, cmd.watts);
          this.status.push(Uint8Array.of(0x08, cmd.watts & 0xff, (cmd.watts >> 8) & 0xff));
          break;
        case 'setSim':
          this.mode = 'sim';
          this.sim = cmd.params;
          break;
        case 'reset':
          this.mode = 'none';
          this.controlled = false;
          break;
        case 'startResume':
        case 'stopPause':
        case 'setWheelCircumference':
          break;
        default:
          result = FTMS_RESULT.NOT_SUPPORTED;
      }
    }
    const response = encodeControlResponse(op, result);
    setTimeout(() => this.cp.push(response), 15);
  }

  /** Sim-model force at flywheel speed v (N). */
  simForce(v: number, p: SimParams = this.sim, massKg = this.cfg.massKg): number {
    const theta = Math.atan(p.gradePct / 100);
    const air = v + p.windMps;
    return massKg * G * (Math.sin(theta) + p.crr * Math.cos(theta)) + p.cwKgPerM * air * Math.abs(air);
  }

  /** Advance the hidden physics by dt seconds. */
  step(dt: number): void {
    const r = this.rider();
    const k = r.mode;
    const circ = this.physicalRatio * this.cfg.wheelM; // metres per crank revolution
    let targetP: number;
    let cadence: number;
    if (r.coasting) {
      cadence = 0;
      targetP = 0;
    } else if (this.mode === 'erg') {
      cadence = r.cadenceRpm;
      targetP = cadence > 15 ? this.ergTarget : 0;
    } else if (this.mode === 'sim') {
      if (k === 'cadence') {
        cadence = r.cadenceRpm;
        const v = (cadence / 60) * circ;
        targetP = Math.max(0, this.simForce(v) * v);
      } else {
        const v = this.solveSpeed(r.powerW);
        cadence = Math.min(150, (v / circ) * 60);
        const vc = (cadence / 60) * circ;
        targetP = Math.max(0, Math.min(r.powerW, this.simForce(vc) * vc));
        if (cadence >= 150) targetP = Math.max(0, this.simForce(vc) * vc);
      }
    } else {
      cadence = r.cadenceRpm;
      targetP = r.powerW;
    }
    const a = 1 - Math.exp(-dt / this.cfg.tauSec);
    this.power += (targetP - this.power) * a;
    // Cadence responds faster (rider legs), smooth slightly.
    this.cadence += (cadence - this.cadence) * Math.min(1, dt / 0.3);
    this.speedMps = (this.cadence / 60) * circ;
    this.distanceM += this.speedMps * dt;
    this.elapsedSec += dt;
    // Crank revolutions for CPS
    const prev = Math.floor(this.crankRevs);
    this.crankRevs += (this.cadence / 60) * dt;
    const now = Math.floor(this.crankRevs);
    if (now > prev && this.cadence > 0) {
      const fracInto = this.crankRevs - now; // revolutions past the last whole one
      const tEvent = this.elapsedSec - fracInto / (this.cadence / 60);
      this.lastCrankEventTicks = Math.round(tEvent * 1024) & 0xffff;
      this.crankRevsInt = now & 0xffff;
    }
  }

  /** Flywheel speed at which a constant-power rider equilibrates under the sim load. */
  private solveSpeed(powerW: number): number {
    if (powerW <= 0) return 0;
    let lo = 0;
    let hi = 30;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      const p = this.simForce(mid) * mid;
      if (p > powerW) hi = mid;
      else lo = mid;
    }
    return (lo + hi) / 2;
  }

  /** Emit one round of notifications. */
  notifyNow(): void {
    this.ibd.push(
      encodeIndoorBikeData({
        speedKmh: this.speedMps * 3.6,
        ...(this.cfg.ibdCadence ? { cadenceRpm: this.cadence } : {}),
        powerW: this.power,
        elapsedTimeS: this.elapsedSec,
      }),
    );
    this.cpsMeas.push(
      encodeCyclingPower({
        powerW: this.power,
        crankRevs: this.crankRevsInt,
        lastCrankEventTime: this.lastCrankEventTicks,
      }),
    );
  }

  private startTimers(): void {
    if (!this.cfg.autoTick) return;
    this.stopTimers();
    let last = performance.now();
    this.tickTimer = setInterval(() => {
      const now = performance.now();
      this.step(Math.min(0.5, (now - last) / 1000));
      last = now;
    }, this.cfg.tickMs);
    this.notifyTimer = setInterval(() => this.notifyNow(), this.cfg.notifyMs);
  }

  private stopTimers(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.notifyTimer) clearInterval(this.notifyTimer);
    this.tickTimer = null;
    this.notifyTimer = null;
  }

  lastCommandOfType<K extends string>(op: K) {
    for (let i = this.commands.length - 1; i >= 0; i--) {
      const c = this.commands[i]!.cmd;
      if (c.op === op) return c as Extract<typeof c, { op: K }>;
    }
    return undefined;
  }
}

export { FTMS_OP };
