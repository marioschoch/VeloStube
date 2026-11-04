/**
 * Route chunks (SPEC §9.1/9.2): 500 m pieces of road + terrain strip + landmarks, kept within ±2 km.
 * Geometry is merged per chunk; trees use InstancedMesh.
 */
import * as THREE from 'three';
import type { Course } from '@/routes/course';
import type { ProcessedRoute } from '@/routes/model';
import { fmtNumber } from '@/ui/i18n';
import { CHUNK_M, LOAD_RADIUS_M, type QualityConfig } from './quality';
import { COVER } from './terrain/data';
import { flatRadius, type TerrainSampler } from './terrain/sampler';
import { fbm, rng } from './rng';
import {
  chalet,
  chapel,
  cow,
  firTreeGeometry,
  mergeAll,
  signBoard,
  startArch,
  tint,
  transformParts,
  type Geo,
} from './props';

export const ROAD_HALF_WIDTH = 2.5;
const TERRAIN_HALF_WIDTH = 150;

export interface WorldMaterials {
  road: THREE.Material;
  terrain: THREE.Material;
  props: THREE.Material;
  tree: THREE.Material;
}

export function createMaterials(opts: { distanceBias?: boolean } = {}): WorldMaterials {
  const road = new THREE.MeshLambertMaterial({
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  if (opts.distanceBias) {
    // On real terrain the far landscape is a coarser elevation model: pull the road towards the camera by a
    // depth bias that grows with distance (≈ 4e-6·z² m: 4 cm at 100 m, 4 m at 1 km) so distant road
    // stretches stay visible instead of dipping under the 50 m terrain facets.
    road.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\n  gl_Position.z -= 2.4e-6 * gl_Position.w;',
      );
    };
  }
  return {
    road,
    terrain: new THREE.MeshLambertMaterial({ vertexColors: true }),
    props: new THREE.MeshLambertMaterial({ vertexColors: true }),
    tree: new THREE.MeshLambertMaterial({ vertexColors: true }),
  };
}

interface Frame {
  p: THREE.Vector3;
  /** Unit lateral vector (to the right of travel direction). */
  r: THREE.Vector3;
  t: THREE.Vector3;
}

/** Terrain height relative to the world: road level near the road, rising valley slopes further out. */
export function terrainHeight(
  roadY: number,
  lateral: number,
  absE: number,
  absN: number,
  seed: number,
): number {
  const a = Math.abs(lateral);
  if (a <= ROAD_HALF_WIDTH + 0.7) return roadY - 0.12;
  const side = lateral > 0 ? 1 : -1;
  const out = Math.max(0, a - 6);
  const slope = 0.04 + 0.26 * fbm(absE / 900 + side * 3.1, absN / 900, seed);
  const amp = Math.min(30, out * 0.22);
  const bumps = (fbm(absE / 220, absN / 220, seed + 7) - 0.35) * amp;
  const blend = Math.min(1, (a - ROAD_HALF_WIDTH - 0.7) / 4);
  return roadY - 0.12 + blend * (out * slope + bumps + (out > 0 ? 0 : -0.1));
}

export class Chunk {
  readonly group = new THREE.Group();
  private readonly disposables: { dispose(): void }[] = [];

  constructor(
    readonly index: number,
    readonly builtOffset: THREE.Vector3,
  ) {}

  own<T extends { dispose(): void }>(x: T): T {
    this.disposables.push(x);
    return x;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const d of this.disposables) d.dispose();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry && !this.disposables.includes(m.geometry)) m.geometry.dispose();
    });
  }
}

export interface ChunkContext {
  course: Course;
  route: ProcessedRoute;
  seed: number;
  quality: QualityConfig;
  mats: WorldMaterials;
  /** World offset (re-centered origin) subtracted from course coordinates. */
  offset: THREE.Vector3;
  /** Real terrain (built-in routes): no generated terrain strip or random forests; props sit on the terrain. */
  terrain?: TerrainSampler | null;
}

function framesFor(course: Course, d0: number, d1: number, step: number): Frame[] {
  // Catmull-Rom through 10 m route points (+1 control point on each side for seamless chunk joints).
  const ctrl: THREE.Vector3[] = [];
  const first = Math.floor(d0 / 10) - 1;
  const last = Math.ceil(d1 / 10) + 1;
  for (let j = first; j <= last; j++) {
    const s = course.sample(j * 10);
    ctrl.push(new THREE.Vector3(s.x, s.y, s.z));
  }
  const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal');
  const segs = ctrl.length - 1;
  const frames: Frame[] = [];
  for (let d = d0; d <= d1 + 1e-6; d += step) {
    const u = Math.min(1, (d / 10 - first) / segs);
    const p = curve.getPoint(u);
    const t = curve.getTangent(u);
    t.y = 0;
    t.normalize();
    frames.push({ p, t, r: new THREE.Vector3(-t.z, 0, t.x) });
  }
  return frames;
}

function ribbon(
  frames: Frame[],
  offsetA: number,
  offsetB: number,
  dy: number,
  color: THREE.Color,
  every?: { on: number; period: number; step: number },
): Geo | null {
  const pos: number[] = [];
  const col: number[] = [];
  for (let i = 0; i < frames.length - 1; i++) {
    if (every) {
      const along = (i * every.step) % every.period;
      if (along >= every.on) continue;
    }
    const a = frames[i]!;
    const b = frames[i + 1]!;
    const v = (f: Frame, o: number) => [f.p.x + f.r.x * o, f.p.y + dy, f.p.z + f.r.z * o];
    const a0 = v(a, offsetA);
    const a1 = v(a, offsetB);
    const b0 = v(b, offsetA);
    const b1 = v(b, offsetB);
    // Counter-clockwise seen from above (normals +y): (a0, a1, b0) and (a1, b1, b0).
    pos.push(...a0, ...a1, ...b0, ...a1, ...b1, ...b0);
    for (let k = 0; k < 6; k++) col.push(color.r, color.g, color.b);
  }
  if (pos.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function buildRoad(frames: Frame[], step: number): Geo {
  const parts: Geo[] = [];
  const asphalt = new THREE.Color(0x3b3f45);
  const white = new THREE.Color(0xe8e8e2);
  const shoulder = new THREE.Color(0x8f8a78);
  parts.push(ribbon(frames, -ROAD_HALF_WIDTH, ROAD_HALF_WIDTH, 0, asphalt)!);
  parts.push(ribbon(frames, -ROAD_HALF_WIDTH - 0.7, -ROAD_HALF_WIDTH, -0.05, shoulder)!);
  parts.push(ribbon(frames, ROAD_HALF_WIDTH, ROAD_HALF_WIDTH + 0.7, -0.05, shoulder)!);
  parts.push(ribbon(frames, -ROAD_HALF_WIDTH + 0.15, -ROAD_HALF_WIDTH + 0.27, 0.02, white)!);
  parts.push(ribbon(frames, ROAD_HALF_WIDTH - 0.27, ROAD_HALF_WIDTH - 0.15, 0.02, white)!);
  const dashes = ribbon(frames, -0.06, 0.06, 0.02, white, { on: 3, period: 9, step });
  if (dashes) parts.push(dashes);
  return mergeAll(parts);
}

function buildTerrain(frames: Frame[], ctx: ChunkContext): Geo {
  const q = ctx.quality;
  const lats: number[] = [];
  for (let l = -TERRAIN_HALF_WIDTH; l <= TERRAIN_HALF_WIDTH + 1e-6; l += q.terrainStep) lats.push(l);
  for (const extra of [-ROAD_HALF_WIDTH - 0.7, ROAD_HALF_WIDTH + 0.7, -7, 7]) lats.push(extra);
  lats.sort((a, b) => a - b);
  const uniq = lats.filter((l, i) => i === 0 || Math.abs(l - lats[i - 1]!) > 0.5);
  const rows = frames.length;
  const cols = uniq.length;
  const pos = new Float32Array(rows * cols * 3);
  const col = new Float32Array(rows * cols * 3);
  const meadow = new THREE.Color(0x5b9a3e);
  const meadow2 = new THREE.Color(0x7aa64a);
  const forest = new THREE.Color(0x3f7434);
  const tmp = new THREE.Color();
  const absE = ctx.route.meta.originE + ctx.offset.x;
  const absN = ctx.route.meta.originN - ctx.offset.z;
  for (let i = 0; i < rows; i++) {
    const f = frames[i]!;
    for (let j = 0; j < cols; j++) {
      const l = uniq[j]!;
      const x = f.p.x + f.r.x * l;
      const z = f.p.z + f.r.z * l;
      const y = terrainHeight(f.p.y, l, absE + x, absN - z, ctx.seed);
      const k = (i * cols + j) * 3;
      pos[k] = x;
      pos[k + 1] = y;
      pos[k + 2] = z;
      const n = fbm((absE + x) / 120, (absN - z) / 120, ctx.seed + 3);
      tmp.copy(meadow).lerp(meadow2, n);
      if (Math.abs(l) > 60) tmp.lerp(forest, Math.min(0.6, (Math.abs(l) - 60) / 150));
      col[k] = tmp.r;
      col[k + 1] = tmp.g;
      col[k + 2] = tmp.b;
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < rows - 1; i++)
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      idx.push(a, b, c, b, d, c); // normals +y
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function frameAt(frames: Frame[], d0: number, step: number, d: number): Frame {
  const i = Math.max(0, Math.min(frames.length - 1, Math.round((d - d0) / step)));
  return frames[i]!;
}

/** Build one chunk. */
export function buildChunk(index: number, ctx: ChunkContext): Chunk {
  const { course, route, quality: q } = ctx;
  const L = course.length;
  const d0 = index * CHUNK_M;
  const d1 = Math.min(L, d0 + CHUNK_M);
  const chunk = new Chunk(index, ctx.offset.clone());
  const roadStep = 2.5;
  const frames = framesFor(course, d0, d1, roadStep).map((f) => ({ ...f, p: f.p.clone().sub(ctx.offset) }));
  const roadGeo = chunk.own(buildRoad(frames, roadStep));
  chunk.group.add(new THREE.Mesh(roadGeo, ctx.mats.road));

  const tFrames = framesFor(course, d0, d1, q.terrainAlong).map((f) => ({
    ...f,
    p: f.p.clone().sub(ctx.offset),
  }));
  const real = ctx.terrain ?? null;
  if (!real) {
    const terrain = new THREE.Mesh(chunk.own(buildTerrain(tFrames, ctx)), ctx.mats.terrain);
    terrain.receiveShadow = q.shadows;
    chunk.group.add(terrain);
  }

  const R = rng(ctx.seed ^ Math.imul(index + 1, 2654435761));
  const absE = route.meta.originE + ctx.offset.x;
  const absN = route.meta.originN - ctx.offset.z;
  const flatR = flatRadius(10);
  const yAt = (f: Frame, l: number) => {
    const x = f.p.x + f.r.x * l;
    const z = f.p.z + f.r.z * l;
    return {
      x,
      z,
      y: real
        ? real.surface(absE + x, absN - z, flatR)
        : terrainHeight(f.p.y, l, absE + x, absN - z, ctx.seed),
    };
  };
  /** On real terrain props only go where the map says they fit. */
  const fits = (x: number, z: number, ok: number[]) => !real || ok.includes(real.cover(absE + x, absN - z));
  const props: Geo[] = [];
  const faceRoad = (f: Frame, side: number) => Math.atan2(-f.r.x * side, -f.r.z * side);

  // Fir forests (InstancedMesh)
  const treeMatrices: THREE.Matrix4[] = [];
  const clusters = real ? 0 : Math.round((1.2 + R() * 2.2) * q.density * 1.5);
  for (let c = 0; c < clusters; c++) {
    const f = frameAt(tFrames, d0, q.terrainAlong, d0 + R() * (d1 - d0));
    const side = R() < 0.5 ? -1 : 1;
    const centerL = side * (30 + R() * 100);
    const n = Math.round((15 + R() * 30) * q.density);
    for (let k = 0; k < n; k++) {
      const l = centerL + (R() - 0.5) * 50;
      if (Math.abs(l) < 10) continue;
      const along = (R() - 0.5) * 50;
      const base = yAt(f, l);
      const x = base.x + f.t.x * along;
      const z = base.z + f.t.z * along;
      const h = 9 + R() * 12;
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(x, base.y - 0.3, z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), R() * Math.PI),
        new THREE.Vector3(h * 0.9, h, h * 0.9),
      );
      treeMatrices.push(m);
    }
  }
  if (treeMatrices.length) {
    const geo = treeGeometry();
    const inst = new THREE.InstancedMesh(geo, ctx.mats.tree, treeMatrices.length);
    treeMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.castShadow = q.shadows;
    inst.computeBoundingSphere();
    chunk.group.add(inst);
  }

  // Chalet / chapel / cows (merged)
  if (R() < 0.3) {
    const f = frameAt(tFrames, d0, q.terrainAlong, d0 + 50 + R() * (d1 - d0 - 100));
    const side = R() < 0.5 ? -1 : 1;
    const p = yAt(f, side * (24 + R() * 14));
    if (fits(p.x, p.z, [COVER.open, COVER.settlement]))
      props.push(...transformParts(chalet(), p.x, p.y - 0.4, p.z, faceRoad(f, side)));
  }
  if (R() < 0.08) {
    const f = frameAt(tFrames, d0, q.terrainAlong, d0 + 50 + R() * (d1 - d0 - 100));
    const side = R() < 0.5 ? -1 : 1;
    const p = yAt(f, side * (30 + R() * 20));
    if (fits(p.x, p.z, [COVER.open, COVER.settlement]))
      props.push(...transformParts(chapel(), p.x, p.y - 0.3, p.z, faceRoad(f, side) + Math.PI / 2));
  }
  const avgGrade = Math.abs(course.sample((d0 + d1) / 2).gradePct);
  if (avgGrade < 2 && R() < 0.35 * Math.max(0.5, q.density)) {
    const f = frameAt(tFrames, d0, q.terrainAlong, d0 + R() * (d1 - d0));
    const side = R() < 0.5 ? -1 : 1;
    const centerL = side * (18 + R() * 30);
    const n = 3 + Math.floor(R() * 4);
    for (let k = 0; k < n; k++) {
      const p = yAt(f, centerL + (R() - 0.5) * 16);
      const along = (R() - 0.5) * 20;
      if (!fits(p.x, p.z, [COVER.open])) continue;
      props.push(
        ...transformParts(cow(), p.x + f.t.x * along, p.y - 0.05, p.z + f.t.z * along, R() * Math.PI * 2),
      );
    }
  }
  if (props.length) {
    const mesh = new THREE.Mesh(chunk.own(mergeAll(props)), ctx.mats.props);
    mesh.castShadow = q.shadows;
    chunk.group.add(mesh);
  }

  // Signs: start/finish arch, km markers, climbs, waypoints
  const placeSign = (obj: THREE.Object3D, d: number, lateral: number, rotate = 0) => {
    const f = frameAt(frames, d0, roadStep, d);
    const p = f.p.clone().addScaledVector(f.r, lateral);
    obj.position.copy(p);
    obj.rotation.y = Math.atan2(f.t.x, f.t.z) + rotate;
    chunk.group.add(obj);
  };
  if (index === 0) placeSign(startArch(), 2, 0);
  for (let km = Math.ceil(d0 / 1000) * 1000; km < d1; km += 1000) {
    if (km === 0) continue;
    placeSign(
      signBoard(`${km / 1000} km`, {
        width: 1.2,
        height: 0.6,
        postHeight: 1,
        bg: '#ffffff',
        fg: '#1b1b1b',
        posts: 1,
      }),
      km,
      ROAD_HALF_WIDTH + 1.3,
      Math.PI,
    );
  }
  for (const c of route.climbs) {
    if (c.startD >= d0 && c.startD < d1) {
      placeSign(
        signBoard(`Anstieg ${fmtNumber(c.lengthM / 1000, 1)} km · Ø ${fmtNumber(c.avgGradePct, 1)} %`, {
          width: 7.4,
          height: 1,
          postHeight: 4.2,
        }),
        c.startD,
        0,
        Math.PI,
      );
    }
    if (c.endD >= d0 && c.endD < d1) {
      const alt = Math.round(course.sample(c.endD).y);
      placeSign(
        signBoard(`Passhöhe ${alt} m`, {
          width: 2.6,
          height: 0.9,
          postHeight: 1.6,
          bg: '#ffffff',
          fg: '#d52b1e',
          flag: true,
        }),
        c.endD,
        ROAD_HALF_WIDTH + 2,
        Math.PI,
      );
    }
  }
  for (const w of route.waypoints) {
    if (w.d >= d0 && w.d < d1) {
      placeSign(
        signBoard(w.name, {
          width: 2.2,
          height: 0.5,
          postHeight: 1.8,
          bg: '#8a5a33',
          fg: '#fff6e0',
          posts: 1,
        }),
        w.d,
        -(ROAD_HALF_WIDTH + 2),
        Math.PI,
      );
    }
  }
  return chunk;
}

let sharedTree: THREE.BufferGeometry | null = null;
function treeGeometry(): THREE.BufferGeometry {
  if (!sharedTree) sharedTree = firTreeGeometry();
  return sharedTree;
}

/** Keeps the chunks within ±LOAD_RADIUS around the rider and disposes everything else. */
export class ChunkManager {
  readonly root = new THREE.Group();
  private readonly chunks = new Map<number, Chunk>();
  readonly count: number;

  constructor(private ctx: ChunkContext) {
    this.count = Math.max(1, Math.ceil(ctx.course.length / CHUNK_M));
  }

  setQuality(q: QualityConfig): void {
    this.ctx = { ...this.ctx, quality: q };
    this.clear();
  }

  setOffset(offset: THREE.Vector3): void {
    this.ctx.offset.copy(offset);
    for (const c of this.chunks.values()) c.group.position.copy(c.builtOffset).sub(offset);
  }

  wanted(d: number): number[] {
    const lo = Math.floor((d - LOAD_RADIUS_M) / CHUNK_M);
    const hi = Math.floor((d + LOAD_RADIUS_M) / CHUNK_M);
    const out = new Set<number>();
    for (let k = lo; k <= hi; k++) {
      if (this.ctx.course.loop) out.add(((k % this.count) + this.count) % this.count);
      else if (k >= 0 && k < this.count) out.add(k);
    }
    return [...out];
  }

  /** Load/unload around d. Builds at most `maxBuilds` chunks per call (nearest first) to avoid stutter. */
  update(d: number, maxBuilds = 1): void {
    const want = this.wanted(d);
    const wantSet = new Set(want);
    for (const [k, c] of this.chunks) {
      if (!wantSet.has(k)) {
        c.dispose();
        this.chunks.delete(k);
      }
    }
    const cur = Math.floor(d / CHUNK_M);
    const missing = want.filter((k) => !this.chunks.has(k));
    const dist = (k: number) => {
      const raw = Math.abs(k - (this.ctx.course.loop ? ((cur % this.count) + this.count) % this.count : cur));
      return this.ctx.course.loop ? Math.min(raw, this.count - raw) : raw;
    };
    missing.sort((a, b) => dist(a) - dist(b));
    for (const k of missing.slice(0, maxBuilds)) {
      const c = buildChunk(k, this.ctx);
      c.group.position.copy(c.builtOffset).sub(this.ctx.offset);
      this.chunks.set(k, c);
      this.root.add(c.group);
    }
  }

  get loaded(): number[] {
    return [...this.chunks.keys()];
  }

  clear(): void {
    for (const c of this.chunks.values()) c.dispose();
    this.chunks.clear();
  }

  dispose(): void {
    this.clear();
    this.root.removeFromParent();
  }
}

export { tint };
