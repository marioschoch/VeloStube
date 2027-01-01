/**
 * FTMS codec (Bluetooth SIG Fitness Machine Service 1.0). Byte formats verified in docs/PROTOCOLS.md §1.
 * Pure functions only — no BLE access here.
 */
import { clamp, getUint24LE, setUint24LE } from '@/ble/bytes';
import type { SimParams } from '@/trainer/types';

export const FTMS_OP = {
  REQUEST_CONTROL: 0x00,
  RESET: 0x01,
  SET_TARGET_RESISTANCE: 0x04,
  SET_TARGET_POWER: 0x05,
  START_RESUME: 0x07,
  STOP_PAUSE: 0x08,
  SET_SIM_PARAMS: 0x11,
  SET_WHEEL_CIRCUMFERENCE: 0x12,
  RESPONSE: 0x80,
} as const;

export const FTMS_RESULT = {
  SUCCESS: 0x01,
  NOT_SUPPORTED: 0x02,
  INVALID_PARAMETER: 0x03,
  OPERATION_FAILED: 0x04,
  CONTROL_NOT_PERMITTED: 0x05,
} as const;

export const FTMS_RESULT_NAMES: Record<number, string> = {
  0x01: 'success',
  0x02: 'op code not supported',
  0x03: 'invalid parameter',
  0x04: 'operation failed',
  0x05: 'control not permitted',
};

export interface IndoorBikeData {
  flags: number;
  speedKmh?: number;
  avgSpeedKmh?: number;
  cadenceRpm?: number;
  avgCadenceRpm?: number;
  totalDistanceM?: number;
  resistanceLevel?: number;
  powerW?: number;
  avgPowerW?: number;
  totalEnergyKcal?: number;
  energyPerHourKcal?: number;
  energyPerMinuteKcal?: number;
  heartRateBpm?: number;
  met?: number;
  elapsedTimeS?: number;
  remainingTimeS?: number;
}

const IBD = {
  MORE_DATA: 1 << 0,
  AVG_SPEED: 1 << 1,
  CADENCE: 1 << 2,
  AVG_CADENCE: 1 << 3,
  DISTANCE: 1 << 4,
  RESISTANCE: 1 << 5,
  POWER: 1 << 6,
  AVG_POWER: 1 << 7,
  ENERGY: 1 << 8,
  HEART_RATE: 1 << 9,
  MET: 1 << 10,
  ELAPSED: 1 << 11,
  REMAINING: 1 << 12,
} as const;
export const IBD_FLAGS = IBD;

/** Parse Indoor Bike Data (0x2AD2). Stops gracefully on truncated packets. */
export function parseIndoorBikeData(dv: DataView): IndoorBikeData {
  const len = dv.byteLength;
  if (len < 2) return { flags: 0 };
  const flags = dv.getUint16(0, true);
  const out: IndoorBikeData = { flags };
  let i = 2;
  const has = (n: number) => i + n <= len;

  // bit0 "More Data" is inverted: 0 => Instantaneous Speed present.
  if ((flags & IBD.MORE_DATA) === 0) {
    if (!has(2)) return out;
    out.speedKmh = dv.getUint16(i, true) * 0.01;
    i += 2;
  }
  if (flags & IBD.AVG_SPEED) {
    if (!has(2)) return out;
    out.avgSpeedKmh = dv.getUint16(i, true) * 0.01;
    i += 2;
  }
  if (flags & IBD.CADENCE) {
    if (!has(2)) return out;
    out.cadenceRpm = dv.getUint16(i, true) * 0.5;
    i += 2;
  }
  if (flags & IBD.AVG_CADENCE) {
    if (!has(2)) return out;
    out.avgCadenceRpm = dv.getUint16(i, true) * 0.5;
    i += 2;
  }
  if (flags & IBD.DISTANCE) {
    if (!has(3)) return out;
    out.totalDistanceM = getUint24LE(dv, i);
    i += 3;
  }
  if (flags & IBD.RESISTANCE) {
    if (!has(2)) return out;
    out.resistanceLevel = dv.getInt16(i, true);
    i += 2;
  }
  if (flags & IBD.POWER) {
    if (!has(2)) return out;
    out.powerW = dv.getInt16(i, true);
    i += 2;
  }
  if (flags & IBD.AVG_POWER) {
    if (!has(2)) return out;
    out.avgPowerW = dv.getInt16(i, true);
    i += 2;
  }
  if (flags & IBD.ENERGY) {
    if (!has(5)) return out;
    out.totalEnergyKcal = dv.getUint16(i, true);
    out.energyPerHourKcal = dv.getUint16(i + 2, true);
    out.energyPerMinuteKcal = dv.getUint8(i + 4);
    i += 5;
  }
  if (flags & IBD.HEART_RATE) {
    if (!has(1)) return out;
    out.heartRateBpm = dv.getUint8(i);
    i += 1;
  }
  if (flags & IBD.MET) {
    if (!has(1)) return out;
    out.met = dv.getUint8(i) * 0.1;
    i += 1;
  }
  if (flags & IBD.ELAPSED) {
    if (!has(2)) return out;
    out.elapsedTimeS = dv.getUint16(i, true);
    i += 2;
  }
  if (flags & IBD.REMAINING) {
    if (!has(2)) return out;
    out.remainingTimeS = dv.getUint16(i, true);
    i += 2;
  }
  return out;
}

/** Encode Indoor Bike Data (used by the simulator and test fixtures). */
export function encodeIndoorBikeData(d: Omit<IndoorBikeData, 'flags'>): Uint8Array {
  let flags = 0;
  const parts: [number, (dv: DataView, o: number) => void][] = [];
  if (d.speedKmh !== undefined) {
    const v = Math.round(d.speedKmh / 0.01);
    parts.push([2, (dv, o) => dv.setUint16(o, clamp(v, 0, 0xffff), true)]);
  } else {
    flags |= IBD.MORE_DATA;
  }
  if (d.avgSpeedKmh !== undefined) {
    flags |= IBD.AVG_SPEED;
    const v = Math.round(d.avgSpeedKmh / 0.01);
    parts.push([2, (dv, o) => dv.setUint16(o, v, true)]);
  }
  if (d.cadenceRpm !== undefined) {
    flags |= IBD.CADENCE;
    const v = Math.round(d.cadenceRpm / 0.5);
    parts.push([2, (dv, o) => dv.setUint16(o, clamp(v, 0, 0xffff), true)]);
  }
  if (d.avgCadenceRpm !== undefined) {
    flags |= IBD.AVG_CADENCE;
    const v = Math.round(d.avgCadenceRpm / 0.5);
    parts.push([2, (dv, o) => dv.setUint16(o, v, true)]);
  }
  if (d.totalDistanceM !== undefined) {
    flags |= IBD.DISTANCE;
    const v = Math.round(d.totalDistanceM) & 0xffffff;
    parts.push([3, (dv, o) => setUint24LE(dv, o, v)]);
  }
  if (d.resistanceLevel !== undefined) {
    flags |= IBD.RESISTANCE;
    const v = Math.round(d.resistanceLevel);
    parts.push([2, (dv, o) => dv.setInt16(o, v, true)]);
  }
  if (d.powerW !== undefined) {
    flags |= IBD.POWER;
    const v = clamp(Math.round(d.powerW), -32768, 32767);
    parts.push([2, (dv, o) => dv.setInt16(o, v, true)]);
  }
  if (d.avgPowerW !== undefined) {
    flags |= IBD.AVG_POWER;
    const v = clamp(Math.round(d.avgPowerW), -32768, 32767);
    parts.push([2, (dv, o) => dv.setInt16(o, v, true)]);
  }
  if (d.totalEnergyKcal !== undefined) {
    flags |= IBD.ENERGY;
    const a = d.totalEnergyKcal;
    const b = d.energyPerHourKcal ?? 0;
    const c = d.energyPerMinuteKcal ?? 0;
    parts.push([
      5,
      (dv, o) => {
        dv.setUint16(o, a, true);
        dv.setUint16(o + 2, b, true);
        dv.setUint8(o + 4, c);
      },
    ]);
  }
  if (d.heartRateBpm !== undefined) {
    flags |= IBD.HEART_RATE;
    const v = clamp(Math.round(d.heartRateBpm), 0, 255);
    parts.push([1, (dv, o) => dv.setUint8(o, v)]);
  }
  if (d.elapsedTimeS !== undefined) {
    flags |= IBD.ELAPSED;
    const v = Math.round(d.elapsedTimeS) & 0xffff;
    parts.push([2, (dv, o) => dv.setUint16(o, v, true)]);
  }
  const size = 2 + parts.reduce((n, [s]) => n + s, 0);
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, flags, true);
  let o = 2;
  for (const [s, w] of parts) {
    w(dv, o);
    o += s;
  }
  return out;
}

export interface FtmsFeatures {
  machine: number;
  target: number;
  powerTarget: boolean;
  simulation: boolean;
  resistanceTarget: boolean;
  wheelCircumference: boolean;
  cadenceReported: boolean;
  powerReported: boolean;
  heartRateReported: boolean;
}

export function parseFeature(dv: DataView): FtmsFeatures {
  const machine = dv.byteLength >= 4 ? dv.getUint32(0, true) : 0;
  const target = dv.byteLength >= 8 ? dv.getUint32(4, true) : 0;
  return {
    machine,
    target,
    cadenceReported: (machine & (1 << 1)) !== 0,
    heartRateReported: (machine & (1 << 10)) !== 0,
    powerReported: (machine & (1 << 14)) !== 0,
    resistanceTarget: (target & (1 << 2)) !== 0,
    powerTarget: (target & (1 << 3)) !== 0,
    simulation: (target & (1 << 13)) !== 0,
    wheelCircumference: (target & (1 << 14)) !== 0,
  };
}

export function encodeFeature(f: { machine: number; target: number }): Uint8Array {
  const out = new Uint8Array(8);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, f.machine >>> 0, true);
  dv.setUint32(4, f.target >>> 0, true);
  return out;
}

export function parsePowerRange(dv: DataView): { min: number; max: number; increment: number } {
  return {
    min: dv.getInt16(0, true),
    max: dv.getInt16(2, true),
    increment: dv.byteLength >= 6 ? dv.getUint16(4, true) : 1,
  };
}

export function encodePowerRange(min: number, max: number, increment: number): Uint8Array {
  const out = new Uint8Array(6);
  const dv = new DataView(out.buffer);
  dv.setInt16(0, min, true);
  dv.setInt16(2, max, true);
  dv.setUint16(4, increment, true);
  return out;
}

// ---- Control point: encoders ----

export function encodeRequestControl(): Uint8Array {
  return Uint8Array.of(FTMS_OP.REQUEST_CONTROL);
}

export function encodeReset(): Uint8Array {
  return Uint8Array.of(FTMS_OP.RESET);
}

export function encodeStartResume(): Uint8Array {
  return Uint8Array.of(FTMS_OP.START_RESUME);
}

/** 1 = stop, 2 = pause */
export function encodeStopPause(kind: 1 | 2 = 2): Uint8Array {
  return Uint8Array.of(FTMS_OP.STOP_PAUSE, kind);
}

export function encodeSetTargetPower(watts: number): Uint8Array {
  const out = new Uint8Array(3);
  const dv = new DataView(out.buffer);
  dv.setUint8(0, FTMS_OP.SET_TARGET_POWER);
  dv.setInt16(1, clamp(Math.round(watts), -32768, 32767), true);
  return out;
}

/**
 * Set Target Resistance Level (0x04), `raw` in the trainer's own steps of 0.1. The current specification uses
 * sint16; older trainers and many spin bikes take a single byte.
 */
export function encodeSetTargetResistance(raw: number, bytes: 1 | 2 = 2): Uint8Array {
  const v = Math.round(raw);
  if (bytes === 1) return Uint8Array.of(FTMS_OP.SET_TARGET_RESISTANCE, clamp(v, 0, 255));
  const out = new Uint8Array(3);
  const dv = new DataView(out.buffer);
  dv.setUint8(0, FTMS_OP.SET_TARGET_RESISTANCE);
  dv.setInt16(1, clamp(v, -32768, 32767), true);
  return out;
}

/**
 * Set Indoor Bike Simulation Parameters (0x11):
 * wind sint16 (0.001 m/s), grade sint16 (0.01 %), crr uint8 (0.0001), cw uint8 (0.01 kg/m).
 */
export function encodeSimParams(p: SimParams): Uint8Array {
  const out = new Uint8Array(7);
  const dv = new DataView(out.buffer);
  dv.setUint8(0, FTMS_OP.SET_SIM_PARAMS);
  dv.setInt16(1, clamp(Math.round(p.windMps / 0.001), -32768, 32767), true);
  dv.setInt16(3, clamp(Math.round(p.gradePct / 0.01), -32768, 32767), true);
  dv.setUint8(5, clamp(Math.round(p.crr / 0.0001), 0, 255));
  dv.setUint8(6, clamp(Math.round(p.cwKgPerM / 0.01), 0, 255));
  return out;
}

export function encodeWheelCircumference(meters: number): Uint8Array {
  const out = new Uint8Array(3);
  const dv = new DataView(out.buffer);
  dv.setUint8(0, FTMS_OP.SET_WHEEL_CIRCUMFERENCE);
  dv.setUint16(1, clamp(Math.round((meters * 1000) / 0.1), 0, 0xffff), true);
  return out;
}

// ---- Control point: decoders (simulator + debug log) ----

export type ControlCommand =
  | { op: 'requestControl' }
  | { op: 'reset' }
  | { op: 'startResume' }
  | { op: 'stopPause'; kind: number }
  | { op: 'setTargetPower'; watts: number }
  | { op: 'setSim'; params: SimParams }
  | { op: 'setLevel'; raw: number; bytes: number }
  | { op: 'setWheelCircumference'; meters: number }
  | { op: 'unknown'; opcode: number };

export function decodeControlCommand(dv: DataView): ControlCommand {
  const op = dv.getUint8(0);
  switch (op) {
    case FTMS_OP.REQUEST_CONTROL:
      return { op: 'requestControl' };
    case FTMS_OP.RESET:
      return { op: 'reset' };
    case FTMS_OP.START_RESUME:
      return { op: 'startResume' };
    case FTMS_OP.STOP_PAUSE:
      return { op: 'stopPause', kind: dv.byteLength > 1 ? dv.getUint8(1) : 0 };
    case FTMS_OP.SET_TARGET_POWER:
      return { op: 'setTargetPower', watts: dv.getInt16(1, true) };
    case FTMS_OP.SET_TARGET_RESISTANCE:
      return dv.byteLength >= 3
        ? { op: 'setLevel', raw: dv.getInt16(1, true), bytes: 2 }
        : { op: 'setLevel', raw: dv.getUint8(1), bytes: 1 };
    case FTMS_OP.SET_SIM_PARAMS:
      return {
        op: 'setSim',
        params: {
          windMps: dv.getInt16(1, true) * 0.001,
          gradePct: dv.getInt16(3, true) * 0.01,
          crr: dv.getUint8(5) * 0.0001,
          cwKgPerM: dv.getUint8(6) * 0.01,
        },
      };
    case FTMS_OP.SET_WHEEL_CIRCUMFERENCE:
      return { op: 'setWheelCircumference', meters: (dv.getUint16(1, true) * 0.1) / 1000 };
    default:
      return { op: 'unknown', opcode: op };
  }
}

export interface ControlResponse {
  requestOp: number;
  result: number;
  ok: boolean;
}

export function parseControlResponse(dv: DataView): ControlResponse | null {
  if (dv.byteLength < 3 || dv.getUint8(0) !== FTMS_OP.RESPONSE) return null;
  const requestOp = dv.getUint8(1);
  const result = dv.getUint8(2);
  return { requestOp, result, ok: result === FTMS_RESULT.SUCCESS };
}

export function encodeControlResponse(requestOp: number, result: number): Uint8Array {
  return Uint8Array.of(FTMS_OP.RESPONSE, requestOp, result);
}

// ---- Fitness Machine Status (0x2ADA) ----

export type MachineStatus =
  | { kind: 'reset' }
  | { kind: 'stoppedByUser' }
  | { kind: 'startedByUser' }
  | { kind: 'targetPowerChanged'; watts: number }
  | { kind: 'simParamsChanged' }
  | { kind: 'controlPermissionLost' }
  | { kind: 'other'; code: number };

export function parseStatus(dv: DataView): MachineStatus {
  const code = dv.getUint8(0);
  switch (code) {
    case 0x01:
      return { kind: 'reset' };
    case 0x02:
      return { kind: 'stoppedByUser' };
    case 0x04:
      return { kind: 'startedByUser' };
    case 0x08:
      return { kind: 'targetPowerChanged', watts: dv.byteLength >= 3 ? dv.getInt16(1, true) : 0 };
    case 0x12:
      return { kind: 'simParamsChanged' };
    case 0xff:
      return { kind: 'controlPermissionLost' };
    default:
      return { kind: 'other', code };
  }
}

/** Human readable description of a control point write (debug log). */
export function describeControlCommand(dv: DataView): string {
  const c = decodeControlCommand(dv);
  switch (c.op) {
    case 'setTargetPower':
      return `Set Target Power ${c.watts} W`;
    case 'setSim':
      return `Set Sim grade ${c.params.gradePct.toFixed(2)} % crr ${c.params.crr.toFixed(4)} cw ${c.params.cwKgPerM.toFixed(2)} wind ${c.params.windMps.toFixed(3)}`;
    case 'setLevel':
      return `Set Resistance ${(c.raw / 10).toFixed(1)}`;
    case 'stopPause':
      return `Stop/Pause (${c.kind})`;
    case 'setWheelCircumference':
      return `Wheel ${c.meters.toFixed(3)} m`;
    case 'unknown':
      return `Unknown op 0x${c.opcode.toString(16)}`;
    default:
      return c.op;
  }
}
