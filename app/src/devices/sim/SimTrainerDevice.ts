/**
 * Simulated smart trainer (SPEC §15) exposed as a fake BLE device speaking real bytes: FTMS (KICKR-like,
 * default) or Tacx FE-C over BLE (`protocol: 'fec'`), plus a Cycling Power service with crank data for the
 * cadence fallback.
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
import {
  ANT_BROADCAST,
  decodeTargetPower,
  decodeTrackResistance,
  decodeUserConfig,
  decodeWindResistance,
  encodeCommandStatus,
  encodeGeneralPage,
  encodeTrainerPage,
  FEC_COMMAND_STATUS,
  FEC_PAGE,
  frame,
  unframe,
} from '../fec/protocol';
import type { SimParams } from '@/trainer/types';
import { FakeDevice, type FakeCharacteristic } from './fakeGatt';
import { simRider, type SimRiderState } from './simRider';

/** FTMS (KICKR CORE), FE-C (older Tacx), or FTMS devices that only know one way of braking. */
export type SimTrainerProtocol = 'ftms' | 'fec' | 'ftms-erg' | 'ftms-sim' | 'ftms-level' | 'ftms-none';
export const SIM_TRAINER_PROTOCOLS: SimTrainerProtocol[] = [
  'ftms',
  'fec',
  'ftms-erg',
  'ftms-sim',
  'ftms-level',
  'ftms-none',
];

export interface SimTrainerConfig {
  /** Control protocol (fixed at construction): FTMS (KICKR CORE) or FE-C over BLE (older Tacx). */
  protocol: SimTrainerProtocol;
  /** FE-C: answer each control page with page 71 (command status). Some trainers stay silent. */
  fecCommandStatus: boolean;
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
  protocol: 'ftms',
  fecCommandStatus: true,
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

/** Levels 1…32 in tenths, like most spin bikes. */
const SIM_LEVELS = { min: 10, max: 320, step: 10 };

export type SimTrainerMode = 'none' | 'erg' | 'sim' | 'level';

export type SimCommand =
  | ReturnType<typeof decodeControlCommand>
  | { op: 'userConfig'; riderKg: number; bikeKg: number; wheelDiameterM: number };

export class SimTrainerDevice extends FakeDevice {
  cfg: SimTrainerConfig;
  mode: SimTrainerMode = 'none';
  ergTarget = 0;
  /** Resistance level 0…1. */
  level = 0;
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
  private fecRx!: FakeCharacteristic;
  private fecEvents = 0;
  private fecAccPower = 0;
  private fecSeq = 0;
  private notifyCount = 0;
  /** FE-C page 55 as last received. Tacx uses rider + bike weight in its track-resistance model. */
  userConfig: { riderKg: number; bikeKg: number; wheelDiameterM: number } | null = null;
  private cpsMeas!: FakeCharacteristic;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private notifyTimer: ReturnType<typeof setInterval> | null = null;
  /** Rider override for tests (otherwise the global simRider). */
  riderOverride: SimRiderState | null = null;
  /** Commands received (decoded) — for tests and the sim panel. */
  readonly commands: { t: number; cmd: SimCommand }[] = [];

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

  /** Mass the trainer's own sim model uses: hidden `m_tr`, or rider + bike from FE-C page 55. */
  get modelMassKg(): number {
    const u = this.userConfig;
    return this.cfg.protocol === 'fec' && u ? u.riderKg + u.bikeKg : this.cfg.massKg;
  }

  private can(what: 'erg' | 'sim' | 'level'): boolean {
    const p = this.cfg.protocol;
    return p === 'ftms' || p === 'fec' || p === `ftms-${what}`;
  }

  private build(): void {
    if (this.cfg.protocol === 'fec') this.buildFec();
    else this.buildFtms();

    const cps = this.addService(UUID.CPS);
    this.cpsMeas = cps.addChar(UUID.CPS_MEASUREMENT, { props: { notify: true } });
    cps.addChar(UUID.CPS_FEATURE, { props: { read: true }, onRead: () => Uint8Array.of(0x08, 0, 0, 0) });

    const dis = this.addService(UUID.DIS);
    const enc = new TextEncoder();
    dis.addChar(UUID.MANUFACTURER_NAME, {
      props: { read: true },
      onRead: () => enc.encode('VeloStube Simulator'),
    });
    dis.addChar(UUID.FIRMWARE_REVISION, { props: { read: true }, onRead: () => enc.encode('sim-1.0') });
  }

  private buildFtms(): void {
    const ftms = this.addService(UUID.FTMS);
    const feature = encodeFeature({
      machine: (1 << 1) | (1 << 14) | (1 << 10), // cadence, power, heart rate supported
      target:
        (this.can('erg') ? 1 << 3 : 0) | (this.can('sim') ? 1 << 13 : 0) | (this.can('level') ? 1 << 2 : 0),
    });
    ftms.addChar(UUID.FTMS_FEATURE, { props: { read: true }, onRead: () => feature });
    this.ibd = ftms.addChar(UUID.FTMS_INDOOR_BIKE_DATA, { props: { notify: true } });
    ftms.addChar(UUID.FTMS_SUPPORTED_POWER_RANGE, {
      props: { read: true },
      onRead: () => encodePowerRange(0, 2000, 1),
    });
    if (this.can('level'))
      ftms.addChar(UUID.FTMS_SUPPORTED_RESISTANCE_RANGE, {
        props: { read: true },
        onRead: () => encodePowerRange(SIM_LEVELS.min, SIM_LEVELS.max, SIM_LEVELS.step),
      });
    this.cp = ftms.addChar(UUID.FTMS_CONTROL_POINT, {
      props: { write: true, indicate: true },
      onWrite: (bytes) => this.onControl(bytes),
    });
    this.status = ftms.addChar(UUID.FTMS_STATUS, { props: { notify: true } });
  }

  /** Tacx FE-C over BLE: the trainer notifies ANT frames on `…fec2` and receives them on `…fec3`. */
  private buildFec(): void {
    const fec = this.addService(UUID.FEC);
    this.fecRx = fec.addChar(UUID.FEC_NOTIFY, { props: { notify: true } });
    fec.addChar(UUID.FEC_WRITE, {
      props: { write: true, writeWithoutResponse: true },
      onWrite: (bytes) => this.onFecWrite(bytes),
    });
  }

  private record(cmd: SimCommand): void {
    this.commands.push({ t: Date.now(), cmd });
    if (this.commands.length > 1000) this.commands.splice(0, 500);
  }

  private onFecWrite(bytes: Uint8Array): void {
    const msg = unframe(bytes);
    if (!msg || !msg.checksumOk || msg.page.length !== 8) return; // a real trainer drops corrupt frames
    const page = msg.page;
    const n = page[0]!;
    if (n === FEC_PAGE.REQUEST) {
      // Requested page is in byte 6. Page 54: all three ways of braking.
      if (page[6] === FEC_PAGE.CAPABILITIES) {
        const reply = frame(Uint8Array.of(54, 0xff, 0xff, 0xff, 0xff, 200, 0, 0x07), ANT_BROADCAST);
        setTimeout(() => this.fecRx.push(reply), 15);
      }
      return;
    }
    let status: number = FEC_COMMAND_STATUS.PASS;
    switch (n) {
      case FEC_PAGE.TARGET_POWER: {
        const watts = decodeTargetPower(page);
        this.mode = 'erg';
        this.ergTarget = watts;
        this.record({ op: 'setTargetPower', watts });
        break;
      }
      case FEC_PAGE.TRACK_RESISTANCE: {
        const tr = decodeTrackResistance(page);
        this.mode = 'sim';
        this.sim = { ...this.sim, gradePct: tr.gradePct, crr: tr.crr };
        this.record({ op: 'setSim', params: this.sim });
        break;
      }
      case FEC_PAGE.WIND_RESISTANCE: {
        const w = decodeWindResistance(page);
        this.mode = 'sim';
        this.sim = { ...this.sim, cwKgPerM: w.cwKgPerM, windMps: w.windKmh / 3.6 };
        this.record({ op: 'setSim', params: this.sim });
        break;
      }
      case FEC_PAGE.USER_CONFIG: {
        this.userConfig = decodeUserConfig(page);
        this.record({ op: 'userConfig', ...this.userConfig });
        break;
      }
      default:
        status = FEC_COMMAND_STATUS.NOT_SUPPORTED;
        this.record({ op: 'unknown', opcode: n });
    }
    if (this.cfg.fecCommandStatus) {
      const reply = frame(encodeCommandStatus(n, this.fecSeq++, status), ANT_BROADCAST);
      setTimeout(() => this.fecRx.push(reply), 15);
    }
  }

  private rider(): SimRiderState {
    return this.riderOverride ?? simRider.state;
  }

  private onControl(bytes: Uint8Array): void {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const cmd = decodeControlCommand(dv);
    this.record(cmd);
    const op = bytes[0] ?? 0xff;
    let result: number = FTMS_RESULT.SUCCESS;
    if (cmd.op === 'requestControl') {
      this.controlled = true;
    } else if (this.cfg.requireControl && !this.controlled) {
      result = FTMS_RESULT.CONTROL_NOT_PERMITTED;
    } else {
      const way = { setTargetPower: 'erg', setSim: 'sim', setLevel: 'level' } as const;
      const needs = way[cmd.op as keyof typeof way];
      if (needs && !this.can(needs)) result = FTMS_RESULT.NOT_SUPPORTED;
      else
        switch (cmd.op) {
          case 'setLevel':
            this.mode = 'level';
            this.level = Math.max(
              0,
              Math.min(1, (cmd.raw - SIM_LEVELS.min) / (SIM_LEVELS.max - SIM_LEVELS.min)),
            );
            break;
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
  simForce(v: number, p: SimParams = this.sim, massKg = this.modelMassKg): number {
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
    } else if (this.mode === 'level') {
      // A spin bike's magnet: torque grows with the level, not linearly.
      const torque = 0.3 + 6.5 * this.level ** 1.3; // W per rpm
      cadence = k === 'cadence' ? r.cadenceRpm : Math.min(130, r.powerW / torque);
      targetP = torque * cadence;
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
    this.notifyCount++;
    if (this.cfg.protocol === 'fec') {
      // Tacx broadcasts trainer data (page 25) most often; general FE data (page 16) every other round.
      const powerW = Math.round(this.power);
      this.fecEvents = (this.fecEvents + 1) & 0xff;
      this.fecAccPower = (this.fecAccPower + powerW) & 0xffff;
      const p25 = encodeTrainerPage({
        eventCount: this.fecEvents,
        cadenceRpm: this.cadence,
        accPower: this.fecAccPower,
        powerW,
      });
      this.fecRx.push(frame(p25, ANT_BROADCAST));
      if (this.notifyCount % 2 === 0) {
        const p16 = encodeGeneralPage({
          elapsedS: this.elapsedSec,
          distanceM: this.distanceM,
          speedKmh: this.speedMps * 3.6,
        });
        this.fecRx.push(frame(p16, ANT_BROADCAST));
      }
    } else {
      this.ibd.push(
        encodeIndoorBikeData({
          speedKmh: this.speedMps * 3.6,
          ...(this.cfg.ibdCadence ? { cadenceRpm: this.cadence } : {}),
          powerW: this.power,
          elapsedTimeS: this.elapsedSec,
        }),
      );
    }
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
