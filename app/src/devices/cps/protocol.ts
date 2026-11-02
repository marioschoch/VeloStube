/** Cycling Power Measurement (0x2A63) codec + cadence from crank revolutions. PROTOCOLS.md §4. */

export interface CyclingPowerMeasurement {
  flags: number;
  powerW: number;
  pedalBalancePct?: number;
  accumulatedTorqueNm?: number;
  wheelRevs?: number;
  /** 1/2048 s */
  lastWheelEventTime?: number;
  crankRevs?: number;
  /** 1/1024 s */
  lastCrankEventTime?: number;
  accumulatedEnergyKj?: number;
}

const F = {
  PEDAL_BALANCE: 1 << 0,
  ACC_TORQUE: 1 << 2,
  WHEEL: 1 << 4,
  CRANK: 1 << 5,
  EXTREME_FORCE: 1 << 6,
  EXTREME_TORQUE: 1 << 7,
  EXTREME_ANGLES: 1 << 8,
  TOP_DEAD: 1 << 9,
  BOTTOM_DEAD: 1 << 10,
  ACC_ENERGY: 1 << 11,
} as const;
export const CPS_FLAGS = F;

export function parseCyclingPower(dv: DataView): CyclingPowerMeasurement {
  const len = dv.byteLength;
  const flags = dv.getUint16(0, true);
  const out: CyclingPowerMeasurement = { flags, powerW: len >= 4 ? dv.getInt16(2, true) : 0 };
  let i = 4;
  const has = (n: number) => i + n <= len;
  if (flags & F.PEDAL_BALANCE) {
    if (!has(1)) return out;
    out.pedalBalancePct = dv.getUint8(i) * 0.5;
    i += 1;
  }
  if (flags & F.ACC_TORQUE) {
    if (!has(2)) return out;
    out.accumulatedTorqueNm = dv.getUint16(i, true) / 32;
    i += 2;
  }
  if (flags & F.WHEEL) {
    if (!has(6)) return out;
    out.wheelRevs = dv.getUint32(i, true);
    out.lastWheelEventTime = dv.getUint16(i + 4, true);
    i += 6;
  }
  if (flags & F.CRANK) {
    if (!has(4)) return out;
    out.crankRevs = dv.getUint16(i, true);
    out.lastCrankEventTime = dv.getUint16(i + 2, true);
    i += 4;
  }
  if (flags & F.EXTREME_FORCE) i += 4;
  if (flags & F.EXTREME_TORQUE) i += 4;
  if (flags & F.EXTREME_ANGLES) i += 3;
  if (flags & F.TOP_DEAD) i += 2;
  if (flags & F.BOTTOM_DEAD) i += 2;
  if (flags & F.ACC_ENERGY) {
    if (!has(2)) return out;
    out.accumulatedEnergyKj = dv.getUint16(i, true);
    i += 2;
  }
  return out;
}

export function encodeCyclingPower(m: {
  powerW: number;
  crankRevs?: number;
  lastCrankEventTime?: number;
}): Uint8Array {
  const hasCrank = m.crankRevs !== undefined && m.lastCrankEventTime !== undefined;
  const out = new Uint8Array(hasCrank ? 8 : 4);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, hasCrank ? F.CRANK : 0, true);
  dv.setInt16(2, Math.round(m.powerW), true);
  if (hasCrank) {
    dv.setUint16(4, m.crankRevs! & 0xffff, true);
    dv.setUint16(6, m.lastCrankEventTime! & 0xffff, true);
  }
  return out;
}

/**
 * Cadence from cumulative crank revolutions (uint16) + last crank event time (uint16, 1/1024 s).
 * Handles wraparound of both counters. With no new crank event for `decayAfterMs`, cadence decays to 0.
 */
export class CrankCadence {
  private lastRevs: number | null = null;
  private lastEvent: number | null = null;
  private lastChangeAt = 0;
  private cadence = 0;

  constructor(private readonly decayAfterMs = 3000) {}

  /** Feed a measurement; `nowMs` is the wall clock at reception. Returns current cadence (rpm). */
  update(crankRevs: number, lastCrankEventTime: number, nowMs: number): number {
    if (this.lastRevs === null || this.lastEvent === null) {
      this.lastRevs = crankRevs;
      this.lastEvent = lastCrankEventTime;
      this.lastChangeAt = nowMs;
      return this.cadence;
    }
    const dRevs = (crankRevs - this.lastRevs + 0x10000) % 0x10000;
    const dTicks = (lastCrankEventTime - this.lastEvent + 0x10000) % 0x10000;
    if (dRevs > 0 && dTicks > 0) {
      const rpm = (dRevs / (dTicks / 1024)) * 60;
      // Ignore absurd values (e.g. after long gaps where counters wrapped multiple times).
      if (rpm < 250) this.cadence = rpm;
      this.lastRevs = crankRevs;
      this.lastEvent = lastCrankEventTime;
      this.lastChangeAt = nowMs;
    } else if (nowMs - this.lastChangeAt > this.decayAfterMs) {
      this.cadence = 0;
    }
    return this.cadence;
  }

  /** Call periodically even without packets so the decay applies. */
  current(nowMs: number): number {
    if (nowMs - this.lastChangeAt > this.decayAfterMs) this.cadence = 0;
    return this.cadence;
  }

  reset(): void {
    this.lastRevs = null;
    this.lastEvent = null;
    this.cadence = 0;
  }
}
