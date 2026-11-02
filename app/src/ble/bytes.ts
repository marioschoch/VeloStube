/** Byte helpers shared by protocol codecs and the debug page. */

export function toHex(data: DataView | Uint8Array | ArrayBuffer, sep = ' '): string {
  const bytes = asBytes(data);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(sep);
}

export function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.replace(/0x/gi, '').replace(/[^0-9a-f]/gi, '');
  if (clean.length % 2 !== 0) throw new Error('Hex string must have an even number of digits');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function asBytes(data: DataView | Uint8Array | ArrayBuffer | BufferSource): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof DataView) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data as ArrayBuffer);
}

export function asView(data: DataView | Uint8Array | ArrayBuffer | number[]): DataView {
  if (data instanceof DataView) return data;
  if (Array.isArray(data)) return new DataView(new Uint8Array(data).buffer);
  if (data instanceof Uint8Array) return new DataView(data.buffer, data.byteOffset, data.byteLength);
  return new DataView(data);
}

export function concatBytes(...parts: (Uint8Array | number[])[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function startsWith(a: Uint8Array, prefix: Uint8Array | number[]): boolean {
  if (a.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (a[i] !== prefix[i]) return false;
  return true;
}

export function getUint24LE(dv: DataView, offset: number): number {
  return dv.getUint8(offset) | (dv.getUint8(offset + 1) << 8) | (dv.getUint8(offset + 2) << 16);
}

export function setUint24LE(dv: DataView, offset: number, value: number): void {
  dv.setUint8(offset, value & 0xff);
  dv.setUint8(offset + 1, (value >> 8) & 0xff);
  dv.setUint8(offset + 2, (value >> 16) & 0xff);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
