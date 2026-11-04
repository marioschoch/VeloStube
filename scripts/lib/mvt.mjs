/**
 * Minimal Mapbox Vector Tile (MVT 2.1) decoder: layers → features with properties and geometry in tile units
 * (0…extent, y down). Only what the route builder needs; no dependencies.
 */

function reader(buf) {
  let pos = 0;
  const varint = () => {
    let res = 0;
    let shift = 0;
    for (;;) {
      const b = buf[pos++];
      res += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return res;
      shift += 7;
    }
  };
  return {
    get pos() {
      return pos;
    },
    set pos(p) {
      pos = p;
    },
    varint,
    bytes() {
      const len = varint();
      const out = buf.subarray(pos, pos + len);
      pos += len;
      return out;
    },
    skip(wire) {
      if (wire === 0) varint();
      else if (wire === 1) pos += 8;
      else if (wire === 2) pos += varint();
      else if (wire === 5) pos += 4;
      else throw new Error(`MVT: unsupported wire type ${wire}`);
    },
    double() {
      const v = new DataView(buf.buffer, buf.byteOffset + pos, 8).getFloat64(0, true);
      pos += 8;
      return v;
    },
    float() {
      const v = new DataView(buf.buffer, buf.byteOffset + pos, 4).getFloat32(0, true);
      pos += 4;
      return v;
    },
  };
}

const zigzag = (n) => (n % 2 === 0 ? n / 2 : -(n + 1) / 2);

function decodeValue(buf) {
  const r = reader(buf);
  let v = null;
  while (r.pos < buf.length) {
    const tag = r.varint();
    const f = tag >> 3;
    const w = tag & 7;
    if (f === 1) v = new TextDecoder().decode(r.bytes());
    else if (f === 2) v = r.float();
    else if (f === 3) v = r.double();
    else if (f === 4 || f === 5) v = r.varint();
    else if (f === 6) v = zigzag(r.varint());
    else if (f === 7) v = r.varint() !== 0;
    else r.skip(w);
  }
  return v;
}

/** Geometry commands → rings/lines/points (arrays of [x, y]). */
function decodeGeometry(cmds) {
  const parts = [];
  let cur = null;
  let x = 0;
  let y = 0;
  for (let i = 0; i < cmds.length;) {
    const c = cmds[i++];
    const id = c & 7;
    const count = c >> 3;
    if (id === 7) {
      if (cur && cur.length) cur.push([cur[0][0], cur[0][1]]);
      continue;
    }
    for (let k = 0; k < count; k++) {
      x += zigzag(cmds[i++]);
      y += zigzag(cmds[i++]);
      if (id === 1) {
        cur = [[x, y]];
        parts.push(cur);
      } else cur.push([x, y]);
    }
  }
  return parts;
}

function packedVarints(buf) {
  const r = reader(buf);
  const out = [];
  while (r.pos < buf.length) out.push(r.varint());
  return out;
}

/** Decode a (decompressed) tile. `want` limits decoding to these layer names. */
export function decodeTile(buf, want = null) {
  const r = reader(buf);
  const layers = {};
  while (r.pos < buf.length) {
    const tag = r.varint();
    if (tag >> 3 !== 3) {
      r.skip(tag & 7);
      continue;
    }
    const lb = r.bytes();
    const lr = reader(lb);
    let name = '';
    let extent = 4096;
    const keys = [];
    const values = [];
    const raw = [];
    while (lr.pos < lb.length) {
      const t = lr.varint();
      const f = t >> 3;
      if (f === 1) name = new TextDecoder().decode(lr.bytes());
      else if (f === 2) raw.push(lr.bytes());
      else if (f === 3) keys.push(new TextDecoder().decode(lr.bytes()));
      else if (f === 4) values.push(decodeValue(lr.bytes()));
      else if (f === 5) extent = lr.varint();
      else lr.skip(t & 7);
    }
    if (want && !want.includes(name)) continue;
    const features = raw.map((fb) => {
      const fr = reader(fb);
      let type = 0;
      let tags = [];
      let geom = [];
      while (fr.pos < fb.length) {
        const t = fr.varint();
        const f = t >> 3;
        if (f === 2) tags = packedVarints(fr.bytes());
        else if (f === 3) type = fr.varint();
        else if (f === 4) geom = packedVarints(fr.bytes());
        else fr.skip(t & 7);
      }
      const props = {};
      for (let k = 0; k + 1 < tags.length; k += 2) props[keys[tags[k]]] = values[tags[k + 1]];
      return { type, props, geometry: decodeGeometry(geom) };
    });
    layers[name] = { extent, features };
  }
  return layers;
}
