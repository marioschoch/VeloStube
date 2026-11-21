/**
 * Procedural landmarks built only from Three.js primitives (SPEC §9.3). Static props are emitted as
 * coloured geometries that the chunk builder merges into one mesh per chunk.
 */
import * as THREE from 'three';

export type Geo = THREE.BufferGeometry;

/** Give a geometry a uniform vertex colour and drop uvs so all parts merge. */
export function tint(g: Geo, color: THREE.ColorRepresentation): Geo {
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
}

function place(g: Geo, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): Geo {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1),
  );
  g.applyMatrix4(m);
  return g;
}

const box = (w: number, h: number, d: number, c: THREE.ColorRepresentation) =>
  tint(new THREE.BoxGeometry(w, h, d), c);

/** Gable roof as a triangular prism (width along x, length along z). */
function roof(w: number, h: number, len: number, c: THREE.ColorRepresentation): Geo {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(0, h);
  shape.lineTo(w / 2, 0);
  shape.lineTo(-w / 2, 0);
  const g = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
  g.translate(0, 0, -len / 2);
  return tint(g, c);
}

/** Bernese-style farmhouse/chalet: plaster ground floor, wooden upper floor, balcony, big roof. */
export function chalet(): Geo[] {
  const parts: Geo[] = [];
  parts.push(place(box(10, 3, 8, 0xece6d8), 0, 1.5, 0));
  parts.push(place(box(10, 3, 8, 0x8a5a33), 0, 4.5, 0));
  // balcony on the long side facing +z (road side), with slats
  parts.push(place(box(9, 0.2, 1.2, 0x6f4426), 0, 3.2, 4.6));
  for (let i = -4; i <= 4; i++) parts.push(place(box(0.08, 1, 0.08, 0x5a3820), i, 3.8, 5.15));
  parts.push(place(box(9, 0.12, 0.12, 0x5a3820), 0, 4.3, 5.15));
  // windows (dark)
  for (const x of [-3, 0, 3]) parts.push(place(box(1.2, 1, 0.1, 0x2a3440), x, 1.6, 4.02));
  for (const x of [-2.5, 2.5]) parts.push(place(box(1.2, 1, 0.1, 0x2a3440), x, 4.6, 4.02));
  const r = roof(13, 4.2, 10, 0x7a3b22);
  parts.push(place(r, 0, 6, 0, Math.PI / 2));
  // flower boxes
  parts.push(place(box(9, 0.3, 0.3, 0xd52b1e), 0, 3.45, 5.25));
  return parts;
}

/** Small chapel with a pointed tower. */
export function chapel(): Geo[] {
  const parts: Geo[] = [];
  parts.push(place(box(6, 5, 10, 0xf4f1ea), 0, 2.5, 0));
  parts.push(place(roof(7.2, 3, 10.6, 0x8f2f22), 0, 5, 0));
  parts.push(place(box(2.6, 9, 2.6, 0xf4f1ea), 0, 4.5, -5.8));
  parts.push(place(tint(new THREE.ConeGeometry(1.9, 6, 4), 0x5a2a20), 0, 12, -5.8, Math.PI / 4));
  parts.push(place(box(1.6, 2.6, 0.1, 0x3d2a1e), 0, 1.3, 5.02));
  parts.push(place(box(0.12, 1.2, 0.12, 0xe0c060), 0, 15.6, -5.8));
  parts.push(place(box(0.6, 0.12, 0.12, 0xe0c060), 0, 15.7, -5.8));
  return parts;
}

/** Simple cow (white with brown patches). */
export function cow(): Geo[] {
  const parts: Geo[] = [];
  parts.push(place(box(1.6, 0.8, 0.7, 0xf3efe7), 0, 1.0, 0));
  parts.push(place(box(0.6, 0.5, 0.71, 0x7a4a2a), -0.2, 1.1, 0));
  parts.push(place(box(0.5, 0.45, 0.45, 0xf3efe7), 0.95, 1.2, 0));
  parts.push(place(box(0.2, 0.15, 0.3, 0xd9a6a0), 1.22, 1.05, 0));
  for (const [x, z] of [
    [-0.6, -0.25],
    [-0.6, 0.25],
    [0.6, -0.25],
    [0.6, 0.25],
  ] as const)
    parts.push(place(box(0.15, 0.6, 0.15, 0xe8e2d8), x, 0.3, z));
  return parts;
}

/** Fir tree geometry (two cones + trunk), unit height ~1 (scaled per instance). */
export function firTreeGeometry(): Geo {
  const parts = [
    place(tint(new THREE.CylinderGeometry(0.03, 0.04, 0.2, 5), 0x4b3621), 0, 0.1, 0),
    place(tint(new THREE.ConeGeometry(0.28, 0.6, 7), 0x1f4d2b), 0, 0.45, 0),
    place(tint(new THREE.ConeGeometry(0.2, 0.45, 7), 0x245a31), 0, 0.78, 0),
  ];
  return mergeAll(parts);
}

/** Lighter fir for whole forests: two open cones, 12 triangles, unit height (scaled per instance). */
export function forestTreeGeometry(): Geo {
  const parts = [
    place(tint(new THREE.ConeGeometry(0.3, 0.68, 6, 1, true), 0x234f2c), 0, 0.4, 0),
    place(tint(new THREE.ConeGeometry(0.21, 0.5, 6, 1, true), 0x2b5c33), 0, 0.75, 0),
  ];
  return mergeAll(parts);
}

/** Broadleaf tree for single trees from the map: trunk + faceted round crown, unit height (scaled per instance). */
export function broadleafTreeGeometry(): Geo {
  const crown = new THREE.IcosahedronGeometry(0.33, 0);
  crown.scale(1, 0.9, 1);
  const parts = [
    place(tint(new THREE.CylinderGeometry(0.035, 0.05, 0.45, 5, 1, true), 0x5b4330), 0, 0.225, 0),
    place(tint(crown, 0x4c7a34), 0, 0.66, 0),
  ];
  return mergeAll(parts);
}

/**
 * Chasseral-style transmitter (≈ 120 m): concrete shaft, equipment platforms, red/white antenna mast.
 * Origin at the foot.
 */
export function antennaTower(): Geo {
  const concrete = 0xd9d6cf;
  const grey = 0xb9b5ad;
  const parts: Geo[] = [
    place(tint(new THREE.CylinderGeometry(3.2, 4.2, 62, 12), concrete), 0, 31, 0),
    place(tint(new THREE.CylinderGeometry(7.5, 6.5, 5, 14), grey), 0, 44, 0),
    place(tint(new THREE.CylinderGeometry(8.5, 8.5, 6, 14), concrete), 0, 54, 0),
    place(tint(new THREE.CylinderGeometry(6.2, 7.6, 4, 14), grey), 0, 59, 0),
    place(tint(new THREE.CylinderGeometry(2.2, 3.0, 22, 10), concrete), 0, 73, 0),
    place(tint(new THREE.CylinderGeometry(4.6, 4.6, 3, 12), grey), 0, 82, 0),
    // low building at the foot
    place(box(22, 7, 14, 0xc9c4b8), 9, 3.5, 4),
  ];
  // antenna mast in red/white bands
  for (let k = 0; k < 6; k++)
    parts.push(
      place(tint(new THREE.CylinderGeometry(0.9, 1.1, 6, 8), k % 2 ? 0xffffff : 0xd52b1e), 0, 87 + k * 6, 0),
    );
  parts.push(place(tint(new THREE.CylinderGeometry(0.25, 0.4, 8, 6), 0xd52b1e), 0, 126, 0));
  return mergeAll(parts);
}

export function mergeAll(parts: Geo[]): Geo {
  // Inline merge for non-indexed geometries with position/normal/color.
  let total = 0;
  for (const p of parts) total += p.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let o = 0;
  for (const p of parts) {
    const g = p.index ? p.toNonIndexed() : p;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const a = g.getAttribute('position').array as Float32Array;
    const n = g.getAttribute('normal').array as Float32Array;
    const c =
      (g.getAttribute('color')?.array as Float32Array | undefined) ?? new Float32Array(a.length).fill(1);
    pos.set(a, o);
    nor.set(n, o);
    col.set(c, o);
    o += a.length;
    g.dispose();
    if (g !== p) p.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

/** Transform a list of prop parts into world space. */
export function transformParts(parts: Geo[], x: number, y: number, z: number, ry: number, scale = 1): Geo[] {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry),
    new THREE.Vector3(scale, scale, scale),
  );
  for (const p of parts) p.applyMatrix4(m);
  return parts;
}

// ---- Text / sign textures ----

const textureCache = new Map<string, THREE.CanvasTexture>();

export function textTexture(
  text: string,
  opts: { bg?: string; fg?: string; w?: number; h?: number; font?: string } = {},
): THREE.CanvasTexture {
  const key = `${text}|${opts.bg}|${opts.fg}|${opts.w}|${opts.h}`;
  const hit = textureCache.get(key);
  if (hit) return hit;
  const w = opts.w ?? 512;
  const h = opts.h ?? 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = opts.bg ?? '#d52b1e';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = opts.fg ?? '#ffffff';
  ctx.font = opts.font ?? `bold ${Math.round(h * 0.45)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2, w - 20);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  textureCache.set(key, tex);
  return tex;
}

export function swissFlagTexture(): THREE.CanvasTexture {
  const key = '__swissflag';
  const hit = textureCache.get(key);
  if (hit) return hit;
  const s = 128;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#d52b1e';
  ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = '#fff';
  // Swiss cross: arms 6/32 wide, 20/32 long (federal proportions approx.)
  const u = s / 32;
  ctx.fillRect(13 * u, 6 * u, 6 * u, 20 * u);
  ctx.fillRect(6 * u, 13 * u, 20 * u, 6 * u);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  textureCache.set(key, tex);
  return tex;
}

/** A textured sign board on posts. Returns an Object3D (not merged: it carries its own texture). */
export function signBoard(
  text: string,
  opts: {
    width: number;
    height: number;
    postHeight: number;
    bg?: string;
    fg?: string;
    posts?: 1 | 2;
    flag?: boolean;
  },
): THREE.Group {
  const g = new THREE.Group();
  const postMat = new THREE.MeshLambertMaterial({ color: 0x6b4a2b });
  const posts = opts.posts ?? 2;
  const xs = posts === 1 ? [0] : [-opts.width / 2 + 0.1, opts.width / 2 - 0.1];
  for (const x of xs) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.14, opts.postHeight + opts.height, 0.14), postMat);
    p.position.set(x, (opts.postHeight + opts.height) / 2, 0);
    g.add(p);
  }
  const mat = new THREE.MeshLambertMaterial({
    map: textTexture(text, {
      bg: opts.bg,
      fg: opts.fg,
      w: 512,
      h: Math.round((512 * opts.height) / opts.width),
    }),
  });
  const board = new THREE.Mesh(new THREE.BoxGeometry(opts.width, opts.height, 0.08), [
    postMat,
    postMat,
    postMat,
    postMat,
    mat,
    mat,
  ]);
  board.position.set(0, opts.postHeight + opts.height / 2, 0);
  g.add(board);
  if (opts.flag) {
    const flagMat = new THREE.MeshLambertMaterial({ map: swissFlagTexture() });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 6, 6), postMat);
    pole.position.set(opts.width / 2 + 0.6, 3, 0);
    g.add(pole);
    const flag = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 0.02), flagMat);
    flag.position.set(opts.width / 2 + 1.35, 5.2, 0);
    g.add(flag);
  }
  return g;
}

/**
 * Swiss town sign (Ortstafel, signal 4.27): white name on blue with a white rim; the end-of-town sign (4.28)
 * has a red bar across. Two grey posts; size grows with the name.
 */
export function townSign(name: string, leave: boolean): THREE.Group {
  const height = 0.62;
  const width = Math.max(1.3, Math.min(3.6, 0.7 + name.length * 0.16));
  const key = `__town|${name}|${leave}`;
  let tex = textureCache.get(key);
  if (!tex) {
    const w = 512;
    const h = Math.round((w * height) / width);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0d4f9e';
    ctx.fillRect(0, 0, w, h);
    const rim = Math.max(3, Math.round(h * 0.06));
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = rim;
    ctx.strokeRect(rim * 1.2, rim * 1.2, w - rim * 2.4, h - rim * 2.4);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.round(h * 0.5)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, w / 2, h / 2 + h * 0.02, w - rim * 6);
    if (leave) {
      ctx.strokeStyle = '#d52b1e';
      ctx.lineWidth = Math.round(h * 0.13);
      ctx.beginPath();
      ctx.moveTo(rim * 2, h - rim * 2);
      ctx.lineTo(w - rim * 2, rim * 2);
      ctx.stroke();
    }
    tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    textureCache.set(key, tex);
  }
  const g = new THREE.Group();
  const postMat = new THREE.MeshLambertMaterial({ color: 0x8c9196 });
  const postHeight = 1.6;
  for (const x of [-width / 2 + 0.15, width / 2 - 0.15]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, postHeight + height, 6), postMat);
    p.position.set(x, (postHeight + height) / 2, -0.05); // behind the board
    g.add(p);
  }
  const face = new THREE.MeshLambertMaterial({ map: tex });
  const back = new THREE.MeshLambertMaterial({ color: 0x9aa0a6 });
  // Front = +z: the sign is turned so +z faces the riders it is meant for (see signEvents).
  const board = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.04), [
    back,
    back,
    back,
    back,
    face,
    back,
  ]);
  board.position.set(0, postHeight + height / 2, 0);
  g.add(board);
  return g;
}

/** Start/finish arch spanning the road. */
export function startArch(): THREE.Group {
  const g = new THREE.Group();
  const red = new THREE.MeshLambertMaterial({ color: 0xd52b1e });
  for (const x of [-3.6, 3.6]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.6, 5, 0.6), red);
    p.position.set(x, 2.5, 0);
    g.add(p);
  }
  const mat = new THREE.MeshLambertMaterial({ map: textTexture('START · ZIEL', { w: 1024, h: 128 }) });
  const banner = new THREE.Mesh(new THREE.BoxGeometry(7.8, 1.1, 0.3), [red, red, red, red, mat, mat]);
  banner.position.set(0, 5.2, 0);
  g.add(banner);
  return g;
}
