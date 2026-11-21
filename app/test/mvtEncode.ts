// Minimal MVT encoder for tests (counterpart of src/routes/terrain/mvt.ts).
/** One layer per entry, string/number properties; polygon rings closed (first vertex repeated). */
export function encodeTile(
  layers: Record<
    string,
    {
      extent?: number;
      features: { type: number; props: Record<string, string | number>; geometry: [number, number][][] }[];
    }
  >,
): Uint8Array {
  const out: number[] = [];
  const varint = (arr: number[], v: number) => {
    while (v >= 0x80) {
      arr.push((v & 0x7f) | 0x80);
      v = Math.floor(v / 128);
    }
    arr.push(v);
  };
  const field = (arr: number[], f: number, bytes: number[]) => {
    varint(arr, (f << 3) | 2);
    varint(arr, bytes.length);
    arr.push(...bytes);
  };
  const zz = (n: number) => (n >= 0 ? n * 2 : -n * 2 - 1);
  const enc = new TextEncoder();
  for (const [name, layer] of Object.entries(layers)) {
    const lb: number[] = [];
    varint(lb, (15 << 3) | 0);
    varint(lb, 2);
    field(lb, 1, [...enc.encode(name)]);
    const keys: string[] = [];
    const vals: (string | number)[] = [];
    for (const f of layer.features) {
      const fb: number[] = [];
      const tags: number[] = [];
      for (const [k, v] of Object.entries(f.props)) {
        let ki = keys.indexOf(k);
        if (ki < 0) ki = keys.push(k) - 1;
        let vi = vals.indexOf(v);
        if (vi < 0) vi = vals.push(v) - 1;
        tags.push(ki, vi);
      }
      const tb: number[] = [];
      for (const t of tags) varint(tb, t);
      field(fb, 2, tb);
      varint(fb, 3 << 3);
      varint(fb, f.type);
      const g: number[] = [];
      let x = 0;
      let y = 0;
      for (const part of f.geometry) {
        const ring = f.type === 3 ? part.slice(0, -1) : part;
        varint(g, (1 << 3) | 1);
        varint(g, zz(ring[0]![0] - x));
        varint(g, zz(ring[0]![1] - y));
        [x, y] = ring[0]!;
        if (ring.length > 1) {
          varint(g, ((ring.length - 1) << 3) | 2);
          for (const [px, py] of ring.slice(1)) {
            varint(g, zz(px - x));
            varint(g, zz(py - y));
            x = px;
            y = py;
          }
        }
        if (f.type === 3) varint(g, (1 << 3) | 7);
      }
      field(fb, 4, g);
      field(lb, 2, fb);
    }
    for (const k of keys) field(lb, 3, [...enc.encode(k)]);
    for (const v of vals) {
      const vb: number[] = [];
      if (typeof v === 'string') field(vb, 1, [...enc.encode(v)]);
      else {
        varint(vb, 4 << 3);
        varint(vb, v);
      }
      field(lb, 4, vb);
    }
    varint(lb, 5 << 3);
    varint(lb, layer.extent ?? 4096);
    field(out, 3, lb);
  }
  return new Uint8Array(out);
}
