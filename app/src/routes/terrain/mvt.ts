/**
 * Minimal Mapbox Vector Tile (MVT 2.1) decoder: layers → features with properties and geometry in tile units
 * (0…extent, y down). Only what the terrain builder needs; no dependencies.
 */

export type MvtValue = string | number | boolean | null;

export interface MvtFeature {
  /** 1 point, 2 line, 3 polygon. */
  type: number;
  props: Record<string, MvtValue>;
  /** Points: one-vertex parts; lines: polylines; polygons: closed rings (first vertex repeated). */
  geometry: [number, number][][];
}

export interface MvtLayer {
  extent: number;
  features: MvtFeature[];
}

class Reader {
  pos = 0;
  constructor(private readonly buf: Uint8Array) {}

  get done(): boolean {
    return this.pos >= this.buf.length;
  }

  varint(): number {
    let res = 0;
    let shift = 0;
    for (;;) {
      const b = this.buf[this.pos++]!;
      res += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return res;
      shift += 7;
    }
  }

  bytes(): Uint8Array {
    const len = this.varint();
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }

  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.pos += this.varint();
    else if (wire === 5) this.pos += 4;
    else throw new Error(`MVT: unsupported wire type ${wire}`);
  }

  double(): number {
    const v = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 8).getFloat64(0, true);
    this.pos += 8;
    return v;
  }

  float(): number {
    const v = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 4).getFloat32(0, true);
    this.pos += 4;
    return v;
  }
}

const zigzag = (n: number) => (n % 2 === 0 ? n / 2 : -(n + 1) / 2);
const utf8 = new TextDecoder();

function decodeValue(buf: Uint8Array): MvtValue {
  const r = new Reader(buf);
  let v: MvtValue = null;
  while (!r.done) {
    const tag = r.varint();
    const f = tag >> 3;
    if (f === 1) v = utf8.decode(r.bytes());
    else if (f === 2) v = r.float();
    else if (f === 3) v = r.double();
    else if (f === 4 || f === 5) v = r.varint();
    else if (f === 6) v = zigzag(r.varint());
    else if (f === 7) v = r.varint() !== 0;
    else r.skip(tag & 7);
  }
  return v;
}

function decodeGeometry(cmds: number[]): [number, number][][] {
  const parts: [number, number][][] = [];
  let cur: [number, number][] | null = null;
  let x = 0;
  let y = 0;
  for (let i = 0; i < cmds.length;) {
    const c = cmds[i++]!;
    const id = c & 7;
    const count = c >> 3;
    if (id === 7) {
      if (cur && cur.length) cur.push([cur[0]![0], cur[0]![1]]);
      continue;
    }
    for (let k = 0; k < count; k++) {
      x += zigzag(cmds[i++]!);
      y += zigzag(cmds[i++]!);
      if (id === 1 || !cur) {
        cur = [[x, y]];
        parts.push(cur);
      } else cur.push([x, y]);
    }
  }
  return parts;
}

function packedVarints(buf: Uint8Array): number[] {
  const r = new Reader(buf);
  const out: number[] = [];
  while (!r.done) out.push(r.varint());
  return out;
}

/** Decodes a (decompressed) tile. `want` limits decoding to these layer names. */
export function decodeTile(buf: Uint8Array, want?: readonly string[]): Record<string, MvtLayer> {
  const r = new Reader(buf);
  const layers: Record<string, MvtLayer> = {};
  while (!r.done) {
    const tag = r.varint();
    if (tag >> 3 !== 3) {
      r.skip(tag & 7);
      continue;
    }
    const lb = r.bytes();
    const lr = new Reader(lb);
    let name = '';
    let extent = 4096;
    const keys: string[] = [];
    const values: MvtValue[] = [];
    const raw: Uint8Array[] = [];
    while (!lr.done) {
      const t = lr.varint();
      const f = t >> 3;
      if (f === 1) name = utf8.decode(lr.bytes());
      else if (f === 2) raw.push(lr.bytes());
      else if (f === 3) keys.push(utf8.decode(lr.bytes()));
      else if (f === 4) values.push(decodeValue(lr.bytes()));
      else if (f === 5) extent = lr.varint();
      else lr.skip(t & 7);
    }
    if (want && !want.includes(name)) continue;
    const features = raw.map((fb): MvtFeature => {
      const fr = new Reader(fb);
      let type = 0;
      let tags: number[] = [];
      let geom: number[] = [];
      while (!fr.done) {
        const t = fr.varint();
        const f = t >> 3;
        if (f === 2) tags = packedVarints(fr.bytes());
        else if (f === 3) type = fr.varint();
        else if (f === 4) geom = packedVarints(fr.bytes());
        else fr.skip(t & 7);
      }
      const props: Record<string, MvtValue> = {};
      for (let k = 0; k + 1 < tags.length; k += 2) props[keys[tags[k]!]!] = values[tags[k + 1]!] ?? null;
      return { type, props, geometry: decodeGeometry(geom) };
    });
    layers[name] = { extent, features };
  }
  return layers;
}
