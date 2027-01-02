/**
 * The course itself, streamed in pieces of 100 m: road, signs and roadside scenes ahead of the rider, plants only
 * within sight of the camera. A piece is freed as soon as it lies behind the camera.
 */
import * as THREE from 'three';
import type { Course } from '@/routes/course';
import type { ProcessedRoute } from '@/routes/model';
import { createAnimals, type FaunaAssets } from './fauna';
import { createPlants, floraUniforms, type FloraAssets } from './flora';
import type { Place } from './place';
import { plantsJob } from './plants';
import { createProps, type PropAssets, setRiggedDetail } from './propkit';
import { CHUNK_M, KEEP_BEHIND_M } from './quality';
import { wantedChunks } from './retrace';
import { buildFarRoad, buildRoad, roadMaterial, type RoadContext } from './road';
import { furnish } from './roadside';
import { directionAt, disposeSign, signEvents, type SignEvent } from './signs';
import type { Build, JobQueue } from './stream';
import type { TownSign } from './terrain/data';
import { needed, type View } from './view';

/** Plants come in shorter pieces: they are visible for a few dozen metres only. */
const PLANTS_M = 50;
const FAR_M = 1000;

export interface StripQuality {
  /** Metres of road ahead in full detail, with everything beside it. */
  ahead: number;
  /** How far the road is visible at all. */
  farRadius: number;
  plants: number;
  plantFade: [number, number];
  shadows: boolean;
}

export interface StripAssets {
  flora: FloraAssets | null;
  fauna: FaunaAssets | null;
  props: PropAssets | null;
}

interface Piece {
  group: THREE.Group;
  signs: THREE.Object3D[];
  instanced: THREE.InstancedMesh[];
  road: THREE.BufferGeometry | null;
  roadBuilt: boolean;
}

interface FarPiece {
  k: number;
  mesh: THREE.Mesh;
  parts: number[][];
  /** Which chunks are currently left out. */
  hidden: string;
}

export class CourseStrip {
  readonly root = new THREE.Group();
  readonly count: number;
  private readonly pieces = new Map<number, Piece>();
  private readonly plants = new Map<number, THREE.Mesh | null>();
  private readonly far = new Map<number, FarPiece>();
  private readonly farEmpty = new Set<number>();
  private readonly farCenters: [number, number][] = [];
  private readonly signs: SignEvent[];
  private readonly roadCtx: RoadContext;
  private readonly length: number;

  constructor(
    private readonly course: Course,
    private readonly route: ProcessedRoute,
    private readonly place: Place,
    private q: StripQuality,
    private readonly assets: StripAssets,
    private readonly jobs: JobQueue,
    towns?: { signs: TownSign[]; trackLengthM: number },
  ) {
    this.length = course.length;
    this.count = Math.max(1, Math.ceil(course.length / CHUNK_M));
    this.signs = signEvents(course, route, place.layout, this.count, towns);
    this.roadCtx = { path: place.path, layout: place.layout, town: (x, z) => place.town(x, z) };
    for (let d = 0; d < this.length; d += FAR_M) {
      const s = course.sample(Math.min(this.length, d + FAR_M / 2));
      this.farCenters.push([s.x + place.originE, place.originN - s.z]);
    }
    floraUniforms.uPlantFade.value.set(...q.plantFade);
  }

  get loaded(): number[] {
    return [...this.pieces.keys()];
  }

  setOffset(offset: THREE.Vector3): void {
    this.root.position.set(-offset.x, 0, -offset.z);
  }

  setQuality(q: StripQuality): void {
    this.q = q;
    floraUniforms.uPlantFade.value.set(...q.plantFade);
    this.clear();
  }

  update(v: View, d: number, dir: 1 | -1): void {
    this.updatePieces(d, dir);
    this.updatePlants(d, dir);
    this.updateFar(v);
    this.updateDetail(d);
  }

  /** Animals and props further away get their coarse version. */
  private updateDetail(d: number): void {
    const v = this.place.path.pose(d);
    const reach = this.q.ahead > 500 ? 60 : 28;
    for (const p of this.pieces.values())
      for (const m of p.instanced) {
        const s = m.boundingSphere;
        if (s) setRiggedDetail(m, Math.hypot(s.center.x - v.x, s.center.z - v.z) - s.radius < reach);
      }
  }

  private updatePieces(d: number, dir: 1 | -1): void {
    const { layout } = this.place;
    const want = wantedChunks(layout, d, this.q.ahead, CHUNK_M, this.count, KEEP_BEHIND_M, dir);
    const set = new Set(want);
    for (const k of [...this.pieces.keys()]) if (!set.has(k)) this.dropPiece(k);
    want.forEach((k, order) => {
      if (this.pieces.has(k)) {
        this.jobs.setPriority(`side:${k}`, 40 + order * CHUNK_M);
        return;
      }
      const piece: Piece = {
        group: new THREE.Group(),
        signs: [],
        instanced: [],
        road: null,
        roadBuilt: false,
      };
      this.pieces.set(k, piece);
      this.root.add(piece.group);
      // the road under the rider never waits
      this.jobs.add(`road:${k}`, order * 20 - 50, this.buildRoadPiece(k, piece));
      this.jobs.add(`side:${k}`, 40 + order * CHUNK_M, this.buildSide(k, piece));
    });
  }

  private *buildRoadPiece(k: number, piece: Piece): Build {
    const d0 = k * CHUNK_M;
    const g = buildRoad(this.roadCtx, d0, Math.min(this.length, d0 + CHUNK_M));
    piece.roadBuilt = true;
    if (g) {
      const m = new THREE.Mesh(g, roadMaterial());
      m.receiveShadow = this.q.shadows;
      piece.road = g;
      piece.group.add(m);
    }
    yield;
    for (const ev of this.signs) {
      if (ev.chunk !== k) continue;
      const s = this.place.path.pose(ev.at);
      const t = directionAt(this.course, ev.d);
      const obj = ev.make();
      const x = s.x - t.z * ev.lateral;
      const z = s.z + t.x * ev.lateral;
      const lift = (obj.userData.lift as number | undefined) ?? 0;
      obj.position.set(x, (ev.lateral ? this.place.ground(x, z) : s.y) + lift, z);
      obj.rotation.y = Math.atan2(t.x, t.z) + ev.rotate;
      obj.castShadow = this.q.shadows && !obj.userData.lift;
      piece.group.add(obj);
      piece.signs.push(obj);
      yield;
    }
  }

  private *buildSide(k: number, piece: Piece): Build {
    // assets arrive after the first frames; wait without holding up anything else
    const { fauna, props } = this.assets;
    if (!fauna && !props) {
      this.pendingSides.add(k);
      return;
    }
    const f = yield* furnish(this.place, this.route, k, this.length);
    const add = (m: THREE.InstancedMesh) => {
      piece.group.add(m);
      piece.instanced.push(m);
    };
    if (props)
      for (const [kind, b] of f.props) {
        if (!props.kinds.has(kind)) continue;
        const plain = b.tints.every((c) => c.r === 1 && c.g === 1 && c.b === 1);
        add(createProps(props, kind, b.matrices, this.q.shadows, plain ? undefined : b.tints));
        yield;
      }
    if (fauna)
      for (const [kind, items] of f.animals) {
        if (!fauna.kinds.has(kind)) continue;
        add(createAnimals(fauna, kind, items, this.q.shadows));
        yield;
      }
  }

  private readonly pendingSides = new Set<number>();

  /** Call when assets have arrived: pieces built without them are furnished now. */
  assetsReady(): void {
    for (const k of this.pendingSides) {
      const p = this.pieces.get(k);
      if (p) this.jobs.add(`side:${k}`, 100, this.buildSide(k, p));
    }
    this.pendingSides.clear();
  }

  private dropPiece(k: number): void {
    const p = this.pieces.get(k);
    if (!p) return;
    this.jobs.cancel(`road:${k}`);
    this.jobs.cancel(`side:${k}`);
    this.pendingSides.delete(k);
    p.group.removeFromParent();
    p.road?.dispose();
    for (const s of p.signs) disposeSign(s);
    for (const m of p.instanced) m.dispose();
    this.pieces.delete(k);
  }

  private updatePlants(d: number, dir: 1 | -1): void {
    const flora = this.assets.flora;
    if (!flora) return;
    const count = Math.max(1, Math.ceil(this.length / PLANTS_M));
    const want = wantedChunks(this.place.layout, d, this.q.plantFade[1] + 12, PLANTS_M, count, 16, dir);
    const set = new Set(want);
    for (const [k, m] of this.plants) {
      if (set.has(k)) continue;
      this.jobs.cancel(`plants:${k}`);
      m?.removeFromParent();
      m?.geometry.dispose();
      this.plants.delete(k);
    }
    want.forEach((k, order) => {
      if (this.plants.has(k)) return;
      this.plants.set(k, null);
      this.jobs.add(`plants:${k}`, order * 15, this.buildPlants(k, flora));
    });
  }

  private *buildPlants(k: number, flora: FloraAssets): Build {
    const d0 = k * PLANTS_M;
    const list = yield* plantsJob(
      this.place,
      d0,
      Math.min(this.length, d0 + PLANTS_M),
      this.q.plants,
      this.q.plantFade[1],
    );
    if (!list.length) return;
    const c = this.place.at(d0 + PLANTS_M / 2, 0);
    const mesh = createPlants(flora, list, new THREE.Vector3(c.x, c.y, c.z));
    mesh.receiveShadow = this.q.shadows;
    this.root.add(mesh);
    this.plants.set(k, mesh);
  }

  /** The rest of the road, wherever it is in view: a few long ribbons without details. */
  private updateFar(v: View): void {
    const R = this.q.farRadius;
    for (const [k, f] of this.far) {
      const [e, n] = this.farCenters[k]!;
      if (needed(v, e, n, FAR_M, R, 100)) continue;
      f.mesh.removeFromParent();
      f.mesh.geometry.dispose();
      this.far.delete(k);
    }
    for (let k = 0; k < this.farCenters.length; k++) {
      const [e, n] = this.farCenters[k]!;
      if (!needed(v, e, n, FAR_M, R)) {
        this.jobs.cancel(`far-road:${k}`);
        continue;
      }
      const f = this.far.get(k);
      if (f) this.hideDetailed(f);
      else if (!this.farEmpty.has(k) && !this.jobs.has(`far-road:${k}`))
        this.jobs.add(`far-road:${k}`, 120 + Math.hypot(e - v.e, n - v.n) / 8, this.buildFar(k));
    }
  }

  private *buildFar(k: number): Build {
    const r = buildFarRoad(this.roadCtx, k * FAR_M, Math.min(this.length, (k + 1) * FAR_M), CHUNK_M);
    if (!r) {
      this.farEmpty.add(k);
      return;
    }
    yield;
    const mesh = new THREE.Mesh(r.geometry, roadMaterial());
    const f: FarPiece = { k, mesh, parts: r.parts, hidden: '-' };
    this.hideDetailed(f);
    this.root.add(mesh);
    this.far.set(k, f);
  }

  /** Leave out the stretches that exist in full detail. */
  private hideDetailed(f: FarPiece): void {
    const first = (f.k * FAR_M) / CHUNK_M;
    const show = f.parts.map((_, i) => !this.pieces.get(first + i)?.roadBuilt);
    const key = show.map(Number).join('');
    if (key === f.hidden) return;
    f.hidden = key;
    const index = f.mesh.geometry.index!;
    const a = index.array;
    let q = 0;
    f.parts.forEach((part, i) => {
      if (!show[i]) return;
      for (const x of part) a[q++] = x;
    });
    index.needsUpdate = true;
    f.mesh.geometry.setDrawRange(0, q);
    f.mesh.visible = q > 0;
  }

  private clear(): void {
    for (const k of [...this.pieces.keys()]) this.dropPiece(k);
    for (const [k, m] of this.plants) {
      this.jobs.cancel(`plants:${k}`);
      m?.removeFromParent();
      m?.geometry.dispose();
    }
    this.plants.clear();
    for (const f of this.far.values()) {
      f.mesh.removeFromParent();
      f.mesh.geometry.dispose();
    }
    this.far.clear();
    for (let k = 0; k < this.farCenters.length; k++) this.jobs.cancel(`far-road:${k}`);
  }

  dispose(): void {
    this.clear();
    this.root.removeFromParent();
  }
}
