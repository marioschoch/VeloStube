/** Cycling Speed and Cadence Measurement (0x2A5B) codec and wheel speed. PROTOCOLS.md §4. */

export interface CscMeasurement {
  wheelRevs?: number;
  /** 1/1024 s */
  lastWheelEventTime?: number;
  crankRevs?: number;
  /** 1/1024 s */
  lastCrankEventTime?: number;
}

export function parseCsc(dv: DataView): CscMeasurement {
  const out: CscMeasurement = {};
  if (dv.byteLength < 1) return out;
  const flags = dv.getUint8(0);
  let i = 1;
  if (flags & 1) {
    if (dv.byteLength < i + 6) return out;
    out.wheelRevs = dv.getUint32(i, true);
    out.lastWheelEventTime = dv.getUint16(i + 4, true);
    i += 6;
  }
  if (flags & 2) {
    if (dv.byteLength < i + 4) return out;
    out.crankRevs = dv.getUint16(i, true);
    out.lastCrankEventTime = dv.getUint16(i + 2, true);
  }
  return out;
}

export function encodeCsc(m: CscMeasurement): Uint8Array {
  const wheel = m.wheelRevs !== undefined && m.lastWheelEventTime !== undefined;
  const crank = m.crankRevs !== undefined && m.lastCrankEventTime !== undefined;
  const out = new Uint8Array(1 + (wheel ? 6 : 0) + (crank ? 4 : 0));
  const dv = new DataView(out.buffer);
  dv.setUint8(0, (wheel ? 1 : 0) | (crank ? 2 : 0));
  let i = 1;
  if (wheel) {
    dv.setUint32(i, m.wheelRevs! >>> 0, true);
    dv.setUint16(i + 4, m.lastWheelEventTime! & 0xffff, true);
    i += 6;
  }
  if (crank) {
    dv.setUint16(i, m.crankRevs! & 0xffff, true);
    dv.setUint16(i + 2, m.lastCrankEventTime! & 0xffff, true);
  }
  return out;
}

/** Speed from cumulative wheel revolutions (uint32) and the last event time (uint16, `ticksPerSec`). */
export class WheelSpeed {
  private revs: number | null = null;
  private event = 0;
  private changedAt = 0;
  private kmh = 0;

  constructor(
    private readonly ticksPerSec: number,
    private readonly wheelM: number,
    private readonly decayAfterMs = 3000,
  ) {}

  update(revs: number, event: number, nowMs: number): number {
    if (this.revs === null) {
      this.revs = revs;
      this.event = event;
      this.changedAt = nowMs;
      return 0;
    }
    const dRevs = (revs - this.revs + 2 ** 32) % 2 ** 32;
    const dTicks = (event - this.event + 0x10000) % 0x10000;
    if (dRevs > 0 && dTicks > 0) {
      const kmh = ((dRevs * this.wheelM) / (dTicks / this.ticksPerSec)) * 3.6;
      if (kmh < 130) this.kmh = kmh; // counter resets and multiple wraps give absurd values
      this.revs = revs;
      this.event = event;
      this.changedAt = nowMs;
    } else if (nowMs - this.changedAt > this.decayAfterMs) this.kmh = 0;
    return this.kmh;
  }
}
