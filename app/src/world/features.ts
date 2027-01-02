/**
 * Trees and buildings of the landscape in 400 m cells. All trees of a cell are one draw call of flat images; the
 * few next to the rider are swapped for real tree meshes from a small fixed pool. Buildings are one mesh per cell,
 * detailed near the rider and simple further out.
 */
import { inClearing, type Clearing } from './landmarks/types';
import * as THREE from 'three';
import { CROP, parcelAt } from './fields';
import {
  createTreeImpostors,
  createTreeLod0,
  floraUniforms,
  type FloraAssets,
  type TreeInstance,
  type TreeKind,
} from './flora';
import { fbm, rng } from './rng';
import type { Build, JobQueue } from './stream';
import {
  type BuildingContext,
  buildingsJob,
  type BuildingStats,
  createBuildingContext,
  createBuildingMaterial,
} from './terrain/buildings';
import { COVER, type Building, type TerrainData } from './terrain/data';
import type { TerrainManager } from './terrain/manager';
import { ROAD_HALF, type TerrainSampler } from './terrain/sampler';
import { needed, type View } from './view';

const CELL_M = 400;
/** Forests are scattered on a 10 m lattice. */
const LATTICE = 10;
const LOD0_CAPACITY = 90;
/** Refill the pool of near trees after this much riding (m). */
const LOD0_STEP = 6;

export interface FeatureQuality {
  radius: number;
  buildingDetail: number;
  treeLod: number;
  trees: number;
  shadows: boolean;
}

interface Cell {
  i: number;
  j: number;
  trees: TreeInstance[];
  treeMesh: THREE.Mesh | null;
  treesReady: boolean;
  building: THREE.Mesh | null;
  /** Detail level of `building`, −1 = none yet. */
  lod: number;
}

/** Tree species that would grow here. */
export function speciesAt(e: number, n: number, altitude: number, seed: number, R: () => number): TreeKind {
  const patch = fbm(e / 260, n / 260, seed + 11);
  const conifer = (altitude - 380) / 900 + (patch - 0.5) * 1.5;
  const r = R();
  if (r < conifer) return altitude > 1500 && R() < 0.3 ? 'larch' : R() < 0.62 ? 'spruce_a' : 'spruce_b';
  const k = R();
  return k < 0.55 ? 'beech' : k < 0.8 ? 'oak' : k < 0.93 ? 'birch' : 'spruce_b';
}

const HEIGHT: Record<TreeKind, [number, number]> = {
  spruce_a: [17, 13],
  spruce_b: [10, 9],
  larch: [14, 10],
  beech: [14, 9],
  oak: [12, 8],
  fruit: [4.5, 2.5],
  birch: [10, 7],
  bush: [1.8, 2],
};

export class FeatureManager {
  readonly root = new THREE.Group();
  private readonly cells = new Map<string, Cell>();
  private readonly buildingsByCell = new Map<string, Building[]>();
  private readonly treesByCell = new Map<string, number[]>();
  private readonly near = new Map<TreeKind, THREE.InstancedMesh>();
  private nearAt: { e: number; n: number; cells: number } | null = null;
  private flora: FloraAssets | null = null;
  private readonly buildingMat = createBuildingMaterial();
  private readonly context: BuildingContext;
  readonly stats: BuildingStats = { buildings: 0, gable: 0, triangles: 0 };

  constructor(
    private readonly sampler: TerrainSampler,
    private readonly ground: TerrainManager,
    private readonly data: TerrainData,
    private readonly originE: number,
    private readonly originN: number,
    private q: FeatureQuality,
    private readonly seed: number,
    private readonly jobs: JobQueue,
    private readonly clearings: readonly Clearing[] = [],
  ) {
    floraUniforms.uTreeLodDist.value = q.treeLod;
    this.context = createBuildingContext(data.buildings);
    const push = <T>(map: Map<string, T[]>, k: string, x: T) => {
      const list = map.get(k);
      if (list) list.push(x);
      else map.set(k, [x]);
    };
    for (const b of data.buildings) {
      let e = 0;
      let n = 0;
      for (let k = 0; k < b.pts.length; k += 2) {
        e += b.pts[k]!;
        n += b.pts[k + 1]!;
      }
      push(this.buildingsByCell, this.keyAt((e * 2) / b.pts.length, (n * 2) / b.pts.length), b);
    }
    for (let i = 0; i < data.trees.length / 2; i++)
      push(this.treesByCell, this.keyAt(data.trees[i * 2]!, data.trees[i * 2 + 1]!), i);
  }

  private keyAt(e: number, n: number): string {
    return `${Math.floor(e / CELL_M)},${Math.floor(n / CELL_M)}`;
  }

  setFlora(a: FloraAssets): void {
    this.flora = a;
  }

  setOffset(offset: THREE.Vector3): void {
    this.root.position.set(-offset.x, 0, -offset.z);
  }

  setQuality(q: FeatureQuality): void {
    this.q = q;
    floraUniforms.uTreeLodDist.value = q.treeLod;
    this.clear();
  }

  update(v: View): void {
    const R = this.q.radius;
    const center = (i: number, j: number) => [(i + 0.5) * CELL_M, (j + 0.5) * CELL_M] as const;
    for (const [k, c] of this.cells) {
      const [ce, cn] = center(c.i, c.j);
      if (needed(v, ce, cn, CELL_M, R, 60)) continue;
      this.jobs.cancel(`trees:${k}`);
      this.jobs.cancel(`houses:${k}:0`);
      this.jobs.cancel(`houses:${k}:1`);
      this.disposeCell(c);
      this.cells.delete(k);
    }
    const i0 = Math.floor((v.e - R) / CELL_M);
    const i1 = Math.floor((v.e + R) / CELL_M);
    const j0 = Math.floor((v.n - R) / CELL_M);
    const j1 = Math.floor((v.n + R) / CELL_M);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const [ce, cn] = center(i, j);
        if (!needed(v, ce, cn, CELL_M, R)) continue;
        const k = `${i},${j}`;
        const edge = Math.max(0, Math.hypot(ce - v.e, cn - v.n) - CELL_M / 2);
        let c = this.cells.get(k);
        if (!c) {
          c = { i, j, trees: [], treeMesh: null, treesReady: false, building: null, lod: -1 };
          this.cells.set(k, c);
        }
        if (this.flora && !c.treesReady) {
          const key = `trees:${k}`;
          if (this.jobs.has(key)) this.jobs.setPriority(key, edge + 60);
          else this.jobs.add(key, edge + 60, this.buildTrees(c, k, this.flora));
        }
        const list = this.buildingsByCell.get(k);
        if (!list) continue;
        const lod = edge < this.q.buildingDetail ? 0 : 1;
        if (c.lod === lod || (c.lod === 0 && edge < this.q.buildingDetail + 80)) continue;
        const key = `houses:${k}:${lod}`;
        if (this.jobs.has(key)) this.jobs.setPriority(key, edge + (c.lod < 0 ? 30 : 250));
        else this.jobs.add(key, edge + (c.lod < 0 ? 30 : 250), this.buildHouses(c, list, lod));
      }
    this.updateNearTrees(v);
  }

  // ---------------- buildings ----------------

  /** Footprints that reach into the road are GPS noise: the road wins. */
  private blocksRoad(b: Building): boolean {
    const n = b.pts.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const e0 = b.pts[i * 2]!;
      const n0 = b.pts[i * 2 + 1]!;
      const de = b.pts[j * 2]! - e0;
      const dn = b.pts[j * 2 + 1]! - n0;
      const steps = Math.max(1, Math.ceil(Math.hypot(de, dn) / 3));
      for (let s = 0; s < steps; s++)
        if (this.sampler.road(e0 + (de * s) / steps, n0 + (dn * s) / steps).dist < ROAD_HALF + 0.9)
          return true;
    }
    return false;
  }

  private *buildHouses(c: Cell, all: Building[], lod: 0 | 1): Build {
    const list: Building[] = [];
    for (let i = 0; i < all.length; i++) {
      if (!this.blocksRoad(all[i]!)) list.push(all[i]!);
      if (i % 6 === 5) yield;
    }
    const geo = yield* buildingsJob(
      list,
      {
        ground: (e, n) => this.ground.surface(e, n),
        wx: (e) => e - this.originE,
        wz: (n) => -(n - this.originN),
        roadDist: (e, n) => this.sampler.road(e, n).dist,
      },
      this.seed,
      c.lod < 0 ? this.stats : undefined,
      { lod, context: this.context },
    );
    if (c.building) {
      c.building.removeFromParent();
      c.building.geometry.dispose();
      c.building = null;
    }
    c.lod = lod;
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, this.buildingMat);
    mesh.castShadow = this.q.shadows && lod === 0;
    mesh.receiveShadow = this.q.shadows && lod === 0;
    this.root.add(mesh);
    c.building = mesh;
  }

  // ---------------- trees ----------------

  private *buildTrees(c: Cell, k: string, flora: FloraAssets): Build {
    const s = this.sampler;
    const e0 = c.i * CELL_M;
    const n0 = c.j * CELL_M;
    const R = rng(this.seed ^ Math.imul(c.i + 1, 73856093) ^ Math.imul(c.j + 1, 19349663));
    const out: TreeInstance[] = [];
    const mapped = this.data.trees.length > 0;
    const add = (kind: TreeKind, e: number, n: number, f = 1) => {
      if (inClearing(this.clearings, e, n)) return;
      const [base, more] = HEIGHT[kind];
      out.push({
        kind,
        x: e - this.originE,
        y: this.ground.surface(e, n) - 0.25,
        z: -(n - this.originN),
        h: (base + R() * more) * f,
        w: 0.85 + R() * 0.3,
        tint: 0.82 + R() * 0.36,
        rot: R() * Math.PI * 2,
      });
    };
    const forest = (e: number, n: number) => s.cover(e, n) === COVER.forest;
    const N = CELL_M / LATTICE;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const e = e0 + (i + R()) * LATTICE;
        const n = n0 + (j + R()) * LATTICE;
        const roll = R();
        const cls = s.cover(e, n);
        if (cls === COVER.water || cls === COVER.rock) continue;
        let kind: TreeKind | null = null;
        let f = 1;
        let clear = 6;
        if (cls === COVER.forest) {
          // Only the edge of a forest shows single trees; inside, the dark canopy of the far mesh fills in.
          const inside = forest(e + 25, n) && forest(e - 25, n) && forest(e, n + 25) && forest(e, n - 25);
          const p = this.q.trees * (inside ? 0.8 : 1.35);
          if (roll > p) continue;
          kind = roll < p * 0.12 && !inside ? 'bush' : 'beech';
          if (kind !== 'bush') kind = speciesAt(e, n, s.height(e, n), this.seed, R);
        } else if (cls === COVER.openForest) {
          if (roll > this.q.trees * 0.5) continue;
          kind = roll < 0.05 ? 'bush' : speciesAt(e, n, s.height(e, n) + 250, this.seed, R);
          f = 0.8;
        } else if (cls === COVER.open) {
          const p = parcelAt(e - this.originE, -(n - this.originN), true);
          const tag = (p.id >>> 16) & 255;
          if (p.edge < 5 && tag < 46) {
            // hedgerows between parcels
            if (roll > 0.55) continue;
            kind = roll < 0.42 ? 'bush' : R() < 0.6 ? 'oak' : 'birch';
            f = kind === 'bush' ? 1.15 : 0.75;
            clear = 7;
          } else if (tag > 240 && p.crop <= CROP.pasture && p.edge > 8 && s.height(e, n) < 850) {
            if (roll > 0.7) continue;
            kind = 'fruit';
          } else if (!mapped && roll < 0.004)
            kind = R() < 0.5 ? 'oak' : speciesAt(e, n, s.height(e, n), this.seed, R);
        } else if (roll < (mapped ? 0.02 : 0.05)) kind = R() < 0.5 ? 'bush' : R() < 0.5 ? 'fruit' : 'birch';
        if (!kind || s.road(e, n).dist < ROAD_HALF + clear) continue;
        add(kind, e, n, f);
      }
      if (j % 4 === 3) yield;
    }
    const single = this.treesByCell.get(k) ?? [];
    for (let q = 0; q < single.length; q++) {
      const e = this.data.trees[single[q]! * 2]!;
      const n = this.data.trees[single[q]! * 2 + 1]!;
      if (q % 60 === 59) yield;
      if (s.road(e, n).dist < ROAD_HALF + 2.2) continue;
      const alt = s.height(e, n);
      const r = R();
      if (alt > 1050 && r < 0.65) add(r < 0.35 ? 'spruce_b' : 'spruce_a', e, n, 0.85);
      else add(r < 0.36 ? 'oak' : r < 0.62 ? 'beech' : r < 0.8 ? 'birch' : 'fruit', e, n, 0.85);
    }
    yield;
    c.trees = out;
    c.treesReady = true;
    this.nearAt = null;
    if (!out.length) return;
    const mesh = createTreeImpostors(
      flora,
      out,
      new THREE.Vector3(e0 + CELL_M / 2 - this.originE, out[0]!.y, -(n0 + CELL_M / 2 - this.originN)),
    );
    this.root.add(mesh);
    c.treeMesh = mesh;
  }

  /** Put real tree meshes where the flat images are hidden. */
  private updateNearTrees(v: View): void {
    if (!this.flora) return;
    const at = this.nearAt;
    if (at && Math.hypot(v.e - at.e, v.n - at.n) < LOD0_STEP) return;
    this.nearAt = { e: v.e, n: v.n, cells: this.cells.size };
    const reach = this.q.treeLod + LOD0_STEP + 6;
    const x = v.e - this.originE;
    const z = -(v.n - this.originN);
    const counts = new Map<TreeKind, number>();
    const m = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const tint = new THREE.Color();
    for (const c of this.cells.values()) {
      const dx = Math.abs((c.i + 0.5) * CELL_M - v.e);
      const dn = Math.abs((c.j + 0.5) * CELL_M - v.n);
      if (Math.max(dx, dn) > CELL_M / 2 + reach) continue;
      for (const t of c.trees) {
        const ddx = t.x - x;
        const ddz = t.z - z;
        if (ddx * ddx + ddz * ddz > reach * reach) continue;
        const k = counts.get(t.kind) ?? 0;
        if (k >= LOD0_CAPACITY) continue;
        let mesh = this.near.get(t.kind);
        if (!mesh) {
          mesh = createTreeLod0(this.flora, t.kind, LOD0_CAPACITY, this.q.shadows);
          mesh.frustumCulled = false;
          this.near.set(t.kind, mesh);
          this.root.add(mesh);
        }
        quat.setFromAxisAngle(up, t.rot);
        m.compose(pos.set(t.x, t.y, t.z), quat, scale.set(t.h * t.w, t.h, t.h * t.w));
        mesh.setMatrixAt(k, m);
        mesh.setColorAt(k, tint.setScalar(t.tint));
        counts.set(t.kind, k + 1);
      }
    }
    for (const [kind, mesh] of this.near) {
      mesh.count = counts.get(kind) ?? 0;
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private disposeCell(c: Cell): void {
    for (const m of [c.treeMesh, c.building]) {
      if (!m) continue;
      m.removeFromParent();
      m.geometry.dispose();
    }
  }

  private clear(): void {
    for (const [k, c] of this.cells) {
      this.jobs.cancel(`trees:${k}`);
      this.jobs.cancel(`houses:${k}:0`);
      this.jobs.cancel(`houses:${k}:1`);
      this.disposeCell(c);
    }
    this.cells.clear();
    for (const m of this.near.values()) {
      m.removeFromParent();
      m.dispose();
    }
    this.near.clear();
    this.nearAt = null;
  }

  dispose(): void {
    this.clear();
    this.root.removeFromParent();
  }
}
