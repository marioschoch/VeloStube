/** Heart Rate Measurement (0x2A37). PROTOCOLS.md §5. */
export interface HeartRateMeasurement {
  bpm: number;
  contact?: boolean;
  energyKj?: number;
  rrIntervalsMs: number[];
}

export function parseHeartRate(dv: DataView): HeartRateMeasurement {
  const flags = dv.getUint8(0);
  const wide = (flags & 0x01) !== 0;
  const contactSupported = (flags & 0x04) !== 0;
  const contact = contactSupported ? (flags & 0x02) !== 0 : undefined;
  let i = 1;
  const bpm = wide ? dv.getUint16(i, true) : dv.getUint8(i);
  i += wide ? 2 : 1;
  const out: HeartRateMeasurement = { bpm, rrIntervalsMs: [] };
  if (contact !== undefined) out.contact = contact;
  if (flags & 0x08 && i + 2 <= dv.byteLength) {
    out.energyKj = dv.getUint16(i, true);
    i += 2;
  }
  if (flags & 0x10) {
    while (i + 2 <= dv.byteLength) {
      out.rrIntervalsMs.push((dv.getUint16(i, true) / 1024) * 1000);
      i += 2;
    }
  }
  return out;
}

export function encodeHeartRate(bpm: number, wide = false): Uint8Array {
  if (wide) {
    const out = new Uint8Array(3);
    const dv = new DataView(out.buffer);
    dv.setUint8(0, 0x01);
    dv.setUint16(1, Math.round(bpm), true);
    return out;
  }
  return Uint8Array.of(0x00, Math.max(0, Math.min(255, Math.round(bpm))));
}
