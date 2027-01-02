/**
 * Signs along the course: start arch, kilometre boards, climbs, summits, town signs and waypoints. Every sign is
 * one mesh with two materials (painted parts and the lettered face) and owns its texture, freed when passed.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course } from '@/routes/course';
import type { ProcessedRoute } from '@/routes/model';
import { fmtNumber, tr } from '@/ui/i18n';
import { worldMaterial } from './atmosphere';
import { portalGate } from './portal';
import { CHUNK_M } from './quality';
import { canonicalD, type CourseLayout } from './retrace';
import type { Building, TerrainData, TownSign } from './terrain/data';
import { ROAD_HALF } from './terrain/sampler';

/** A sign on the course: own course distance `d`, placed on the road at `at` (the first pass of that road). */
export interface SignEvent {
  chunk: number;
  d: number;
  at: number;
  lateral: number;
  rotate: number;
  make: () => THREE.Mesh;
}

const SANS = "'Helvetica Neue', Arial, 'Liberation Sans', sans-serif";

let paint: THREE.MeshLambertMaterial | null = null;
function paintMaterial(): THREE.MeshLambertMaterial {
  paint ??= worldMaterial(new THREE.MeshLambertMaterial({ vertexColors: true }), 'sign-paint');
  return paint;
}

function coloured(g: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

const post = (r: number, h: number, x: number, y: number, z: number, color: number) =>
  coloured(new THREE.CylinderGeometry(r, r, h, 8), color).translate(x, y + h / 2, z);

/** Painted parts + a canvas-textured face (group 1) → one mesh that frees everything it made. */
function signMesh(parts: THREE.BufferGeometry[], face: THREE.BufferGeometry, canvas: HTMLCanvasElement) {
  const frame = mergeGeometries(parts)!;
  const g = mergeGeometries([frame, coloured(face, 0xffffff)], true)!;
  for (const p of [...parts, frame, face]) p.dispose();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const lettered = worldMaterial(new THREE.MeshLambertMaterial({ map }), 'sign-face');
  const mesh = new THREE.Mesh(g, [paintMaterial(), lettered]);
  mesh.userData.dispose = () => {
    g.dispose();
    map.dispose();
    lettered.dispose();
  };
  return mesh;
}

function board(
  w: number,
  h: number,
  bg: string,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  return { canvas, ctx };
}

const facePlane = (w: number, h: number, y: number, z: number) =>
  new THREE.PlaneGeometry(w, h).translate(0, y, z);

interface BoardOptions {
  width: number;
  height: number;
  /** Clear height under the board (m). */
  postHeight: number;
  bg?: string;
  fg?: string;
  rim?: string;
  posts?: 1 | 2;
  /** Smaller second line. */
  sub?: string;
  /** Frame colour. */
  frame?: number;
  post?: number;
}

/** A lettered board on one or two posts; its front faces +z. */
export function signBoard(text: string, o: BoardOptions): THREE.Mesh {
  const W = 512;
  const H = Math.round((W * o.height) / o.width);
  const { canvas, ctx } = board(W, H, o.bg ?? '#c8261b');
  ctx.fillStyle = o.fg ?? '#ffffff';
  if (o.rim) {
    ctx.strokeStyle = o.rim;
    ctx.lineWidth = Math.max(3, H * 0.04);
    ctx.strokeRect(ctx.lineWidth * 1.5, ctx.lineWidth * 1.5, W - ctx.lineWidth * 3, H - ctx.lineWidth * 3);
  }
  ctx.font = `700 ${Math.round(H * (o.sub ? 0.4 : 0.52))}px ${SANS}`;
  ctx.fillText(text, W / 2, H * (o.sub ? 0.36 : 0.53), W * 0.88);
  if (o.sub) {
    ctx.font = `500 ${Math.round(H * 0.26)}px ${SANS}`;
    ctx.fillText(o.sub, W / 2, H * 0.74, W * 0.88);
  }
  const y = o.postHeight + o.height / 2;
  const top = o.postHeight + o.height;
  const xs = o.posts === 1 ? [0] : [-o.width / 2 + 0.12, o.width / 2 - 0.12];
  const parts = xs.map((x) => post(o.width > 4 ? 0.075 : 0.035, top - 0.03, x, 0, -0.06, o.post ?? 0x7d8287));
  parts.push(
    coloured(new THREE.BoxGeometry(o.width + 0.04, o.height + 0.04, 0.03), o.frame ?? 0x8d9296).translate(
      0,
      y,
      -0.017,
    ),
  );
  return signMesh(parts, facePlane(o.width, o.height, y, 0.003), canvas);
}

/** Swiss town sign (Ortstafel, signal 4.27): white name on blue; the end-of-town sign (4.28) has a red bar. */
export function townSign(name: string, leave: boolean): THREE.Mesh {
  const height = 0.62;
  const width = Math.max(1.3, Math.min(3.6, 0.7 + name.length * 0.16));
  const W = 512;
  const H = Math.round((W * height) / width);
  const { canvas, ctx } = board(W, H, '#0d4f9e');
  const rim = Math.max(3, Math.round(H * 0.06));
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = rim;
  ctx.strokeRect(rim * 1.2, rim * 1.2, W - rim * 2.4, H - rim * 2.4);
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${Math.round(H * 0.5)}px ${SANS}`;
  ctx.fillText(name, W / 2, H * 0.52, W - rim * 6);
  if (leave) {
    ctx.strokeStyle = '#d52b1e';
    ctx.lineWidth = Math.round(H * 0.13);
    ctx.beginPath();
    ctx.moveTo(rim * 2, H - rim * 2);
    ctx.lineTo(W - rim * 2, rim * 2);
    ctx.stroke();
  }
  const y = 1.6 + height / 2;
  const parts = [-width / 2 + 0.15, width / 2 - 0.15].map((x) =>
    post(0.035, 1.6 + height, x, 0, -0.06, 0x8c9196),
  );
  parts.push(coloured(new THREE.BoxGeometry(width, height, 0.03), 0x9aa0a6).translate(0, y, -0.017));
  return signMesh(parts, facePlane(width, height, y, 0.003), canvas);
}

/** Start/finish arch over the road: a red inflatable tube with a banner. */
export function startArch(): THREE.Mesh {
  const span = ROAD_HALF + 1.7;
  const path = new THREE.CatmullRomCurve3(
    [
      [-span, -0.3],
      [-span, 2.6],
      [-span + 0.7, 4.7],
      [-span + 2.4, 5.6],
      [span - 2.4, 5.6],
      [span - 0.7, 4.7],
      [span, 2.6],
      [span, -0.3],
    ].map(([x, y]) => new THREE.Vector3(x, y, 0)),
    false,
    'centripetal',
  );
  const tube = coloured(new THREE.TubeGeometry(path, 40, 0.5, 14), 0xb81c12);
  const { canvas, ctx } = board(1024, 176, '#ffffff');
  ctx.fillStyle = '#b81c12';
  ctx.font = `800 108px ${SANS}`;
  ctx.fillText(tr('sign.start'), 512, 94, 960);
  const w = 2 * span - 2.6;
  const h = (w * 176) / 1024;
  const front = facePlane(w, h, 4.62, 0.06);
  const back = facePlane(w, h, 0, 0.06).rotateY(Math.PI).translate(0, 4.62, 0);
  const face = mergeGeometries([front, back])!;
  front.dispose();
  back.dispose();
  const slab = coloured(new THREE.BoxGeometry(w + 0.06, h + 0.06, 0.1), 0xd8d8d8).translate(0, 4.62, 0);
  return signMesh([tube, slab], face, canvas);
}

/** Chasseral-style transmitter (≈ 120 m): slender shaft with round equipment decks and a red-white mast. */
export function antennaTower(): THREE.Mesh {
  const profile: [number, number][] = [
    [4.6, 0], [3.9, 14], [3.3, 34], [3.1, 41], [7.6, 43], [7.8, 46.5], [6.2, 47.2], [6.2, 49.5], [8.8, 51], [8.9, 55.5],
    [7.2, 56.2], [7.2, 58.5], [7.9, 59], [7.8, 61.5], [3.1, 62.4], [2.5, 80], [4.7, 80.8], [4.8, 83.2], [2, 83.8], [1.1, 84],
  ]; // prettier-ignore
  const shaft = coloured(
    new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      28,
    ),
    0xb9b7b1,
  );
  const parts = [shaft];
  for (let k = 0; k < 7; k++)
    parts.push(
      coloured(
        new THREE.CylinderGeometry(0.85 - k * 0.09, 0.94 - k * 0.09, 5.4, 12),
        k % 2 ? 0xdedede : 0xb51d13,
      ).translate(0, 86.7 + k * 5.4, 0),
    );
  parts.push(coloured(new THREE.BoxGeometry(24, 7, 14), 0xa8a296).translate(10, 3, 5));
  parts.push(coloured(new THREE.BoxGeometry(25, 0.6, 15), 0x55524c).translate(10, 6.8, 5));
  const g = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  const mesh = new THREE.Mesh(g, paintMaterial());
  mesh.userData.dispose = () => g.dispose();
  return mesh;
}

/**
 * The map data holds a transmitter as a bundle of plain tall prisms. Where they exist, the model takes their exact
 * place and they are left out.
 */
export function placeLandmarks(data: TerrainData): { data: TerrainData; at: { e: number; n: number }[] } {
  const centre = (b: Building) => {
    let e = 0;
    let n = 0;
    for (let k = 0; k < b.pts.length; k += 2) {
      e += (b.pts[k]! * 2) / b.pts.length;
      n += (b.pts[k + 1]! * 2) / b.pts.length;
    }
    return { e, n };
  };
  const drop = new Set<Building>();
  const at = data.landmarks.map((l) => {
    let spot = { e: l.e, n: l.n };
    let top = 55;
    const close = data.buildings
      .map((b) => ({ b, c: centre(b) }))
      .filter(({ c }) => Math.hypot(c.e - l.e, c.n - l.n) < 300);
    for (const { b, c } of close)
      if (b.h > top) {
        top = b.h;
        spot = c;
      }
    if (top > 55) for (const { b, c } of close) if (Math.hypot(c.e - spot.e, c.n - spot.n) < 32) drop.add(b);
    return spot;
  });
  return drop.size
    ? { data: { ...data, buildings: data.buildings.filter((b) => !drop.has(b)) }, at }
    : { data, at };
}

export function disposeSign(m: THREE.Object3D): void {
  m.removeFromParent();
  (m.userData.dispose as (() => void) | undefined)?.();
}

/** Unit travel direction at course distance d (x/z); at a U-turn the direction of approach. */
export function directionAt(course: Course, d: number): THREE.Vector3 {
  const a = course.sample(d - 2);
  const b = course.sample(d + 2);
  const v = new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
  if (v.lengthSq() < 0.25) {
    const c = course.sample(d - 6);
    const e = course.sample(d);
    v.set(e.x - c.x, 0, e.z - c.z);
  }
  if (v.lengthSq() < 1e-9) v.set(1, 0, 0);
  return v.normalize();
}

/**
 * Every sign of the course with the chunk that places it. Signs on repeated road (the way back of an
 * out-and-back) stand on the road of the first pass but face their own riders.
 */
export function signEvents(
  course: Course,
  route: ProcessedRoute,
  layout: CourseLayout,
  count: number,
  towns?: { signs: TownSign[]; trackLengthM: number },
): SignEvent[] {
  const L = course.length;
  const out: SignEvent[] = [];
  const add = (d: number, lateral: number, rotate: number, make: () => THREE.Mesh) => {
    if (!(d >= 0 && d <= L)) return;
    const at = canonicalD(layout, d);
    const chunk = Math.max(0, Math.min(count - 1, Math.floor(at / CHUNK_M)));
    out.push({ chunk, d, at, lateral, rotate, make });
  };
  const edge = ROAD_HALF;
  add(Math.min(14, L), 0, 0, startArch);
  if (course.portal) {
    add(0, 0, 0, () => portalGate(true));
    add(L - 1, 0, 0, () => portalGate());
  }
  for (let km = 1000; km < L; km += 1000)
    add(km, edge + 1.5, Math.PI, () =>
      signBoard(`${km / 1000} km`, {
        width: 0.95,
        height: 0.42,
        postHeight: 0.95,
        bg: '#f4f4f1',
        fg: '#1b1b1b',
        posts: 1,
      }),
    );
  for (const c of route.climbs) {
    add(c.startD, edge + 2, Math.PI, () =>
      signBoard(`${fmtNumber(c.lengthM / 1000, 1)} km · ${fmtNumber(c.avgGradePct, 1)} %`, {
        width: 2.5,
        height: 1.05,
        postHeight: 1.7,
        bg: '#8c4a16',
        rim: '#ffffff',
        sub: tr('sign.climb', { m: Math.round(c.gainM) }),
      }),
    );
    const alt = Math.round(course.sample(c.endD).y);
    add(c.endD, edge + 2, Math.PI, () =>
      signBoard(`${alt} m`, {
        width: 2.3,
        height: 1.05,
        postHeight: 1.7,
        bg: '#8c4a16',
        rim: '#ffffff',
        sub: tr('sign.summit'),
      }),
    );
  }
  if (towns?.signs.length) {
    const scale = towns.trackLengthM > 0 ? L / towns.trackLengthM : 1;
    for (const t of towns.signs) {
      const d = townSignD(course, route, t, scale);
      if (d === null) continue;
      // Leave and enter signs at a seam between two places stand a few metres apart.
      add(t.kind === 'enter' ? Math.min(L, d + 4) : Math.max(0, d - 4), edge + 1.9, Math.PI, () =>
        townSign(t.name, t.kind === 'leave'),
      );
    }
  }
  for (const w of route.waypoints)
    add(w.d, -(edge + 2.2), Math.PI, () =>
      signBoard(w.name, {
        width: 2,
        height: 0.44,
        postHeight: 1.75,
        bg: '#f0b400',
        fg: '#111111',
        posts: 1,
      }),
    );
  return out;
}

/**
 * Course distance of a town sign: the closest course point to its position, searched around its distance on the
 * build track (scaled to the course length). Null when the course does not pass within 40 m there.
 */
export function townSignD(course: Course, route: ProcessedRoute, t: TownSign, scale: number): number | null {
  const L = course.length;
  const x = t.e - route.meta.originE;
  const z = -(t.n - route.meta.originN);
  const center = t.d * scale;
  let best: number | null = null;
  let bd = 40;
  const from = Math.max(0, center - 400);
  const to = Math.min(L, center + 400);
  for (let d = from; d <= to; d += 2) {
    const s = course.sample(d);
    const dd = Math.hypot(s.x - x, s.z - z);
    if (dd < bd) {
      bd = dd;
      best = d;
    }
  }
  return best;
}
