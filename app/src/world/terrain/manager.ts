/**
 * Real terrain for routes with a terrain file (SPEC §9, built-in routes):
 * - near tiles: 400 m × 400 m around the rider at half the elevation grid spacing (10 m, or 5 m on detailed
 *   terrain), road corridor carved in, coloured by land cover, with instanced trees wherever swisstopo maps
 *   forest (and lone firs on the Jura pastures);
 * - detailed terrain ('high', opt-in per route) adds the real buildings and single trees of each tile and a
 *   lake surface with sun glints;
 * - far blocks: 4 km × 4 km covering the whole far grid (≈ 32 km square) at 50/100/200 m by distance from the
 *   route, with holes where near tiles are loaded, and skirts so LOD seams never show sky.
 * Meshes live in route-origin coordinates (x = E − E0, z = −(N − N0)); the root follows the world offset.
 */
import * as THREE from 'three';
import { fbm, rng } from '../rng';
import { antennaTower, broadleafTreeGeometry, forestTreeGeometry } from '../props';
import { buildingsGeometry, type BuildingStats } from './buildings';
import { COVER, gridExtent, type TerrainData } from './data';
import { flatRadius, meshCell, ROAD_HALF, type TerrainSampler } from './sampler';

export const TILE_M = 400;
/** Forest trees are scattered on a 10 m lattice whatever the mesh spacing. */
const TREE_CELL = 10;
const BLOCK_M = 4000;
const SKIRT_NEAR = 18;
const SKIRT_FAR = 60;

export interface TerrainQuality {
  /** Near tiles whose centre lies within this radius (m) are loaded. */
  radius: number;
  /** 0..1 probability of a tree per 10 m forest cell. */
  trees: number;
  shadows: boolean;
}

const C = {
  meadow: new THREE.Color(0x7fa653),
  meadow2: new THREE.Color(0x96b45e),
  pasture: new THREE.Color(0xa4b86a),
  forestFloor: new THREE.Color(0x3d5f30),
  forestFar: new THREE.Color(0x2f4f2a),
  openForest: new THREE.Color(0x5f8640),
  settlement: new THREE.Color(0xa29b88),
  water: new THREE.Color(0x4f7f9e),
  rock: new THREE.Color(0x9c978b),
};

function coverColor(cls: number, out: THREE.Color, far: boolean, n: number, altitude: number): THREE.Color {
  switch (cls) {
    case COVER.forest:
      return out.copy(far ? C.forestFar : C.forestFloor).multiplyScalar(0.9 + 0.2 * n);
    case COVER.openForest:
      return out.copy(C.openForest).lerp(C.meadow, 0.3 * n);
    case COVER.settlement:
      return out.copy(C.settlement).lerp(C.meadow, 0.35);
    case COVER.water:
      return out.copy(C.water);
    case COVER.rock:
      return out.copy(C.rock);
    default: {
      out.copy(C.meadow).lerp(C.meadow2, n);
      // Jura summer pastures turn paler towards the crest.
      if (altitude > 1250) out.lerp(C.pasture, Math.min(0.6, (altitude - 1250) / 500));
      return out;
    }
  }
}

interface Tile {
  key: string;
  group: THREE.Group;
  disposables: { dispose(): void }[];
}

/**
 * Lambert-like terrain with specular sun glints only where the vertex attribute `water` is 1 (lakes).
 * Land shades exactly like the plain terrain material (same Lambert diffuse, no specular).
 */
function waterGlintMaterial(): THREE.MeshPhongMaterial {
  const m = new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0xa8bccb, shininess: 60 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float water;\nvarying float vWater;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vWater = water;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vWater;')
      .replace(
        '#include <specularmap_fragment>',
        '#include <specularmap_fragment>\n  specularStrength = vWater;',
      );
  };
  return m;
}

interface Block {
  mesh: THREE.Mesh;
  /** Grid cells: index base per cell (top-left vertex), cell centre (E, N). */
  cols: number;
  rows: number;
  cell: number;
  e0: number;
  n0: number;
  full: Uint32Array;
}

export class TerrainManager {
  readonly root = new THREE.Group();
  private readonly tiles = new Map<string, Tile>();
  private readonly blocks: Block[] = [];
  private readonly terrainMat: THREE.MeshLambertMaterial | THREE.MeshPhongMaterial;
  private readonly treeMat: THREE.MeshLambertMaterial;
  private readonly treeGeo: THREE.BufferGeometry;
  private readonly tileOrigin: { e: number; n: number; ni: number; nj: number };
  private holesDirty = true;
  private landmarks: THREE.Object3D[] = [];
  /** Near-tile vertex spacing (m). */
  private readonly cell: number;
  private readonly flatR: number;
  /** Detailed terrain: lakes get sun glints (vertex attribute `water`). */
  private readonly glints: boolean;
  private readonly buildingMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly leafGeo = broadleafTreeGeometry();
  /** Real buildings / single trees by tile key (index into data.buildings / data.trees). */
  private readonly buildingsByTile = new Map<string, number[]>();
  private readonly treesByTile = new Map<string, number[]>();
  readonly buildingStats: BuildingStats = { buildings: 0, gable: 0, triangles: 0 };

  constructor(
    readonly sampler: TerrainSampler,
    readonly data: TerrainData,
    private readonly originE: number,
    private readonly originN: number,
    private q: TerrainQuality,
    private readonly seed: number,
  ) {
    this.cell = meshCell(data);
    this.flatR = flatRadius(this.cell);
    this.glints = data.detail === 'high';
    this.terrainMat = this.glints
      ? waterGlintMaterial()
      : new THREE.MeshLambertMaterial({ vertexColors: true });
    this.treeMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.treeGeo = forestTreeGeometry();
    const ne = gridExtent(data.near);
    this.tileOrigin = {
      e: ne.minE,
      n: ne.maxN,
      ni: Math.floor((ne.maxE - ne.minE) / TILE_M),
      nj: Math.floor((ne.maxN - ne.minN) / TILE_M),
    };
    this.indexFeatures();
    this.buildBlocks();
    this.buildLandmarks();
  }

  private tileKeyAt(e: number, n: number): string {
    const o = this.tileOrigin;
    return `${Math.floor((e - o.e) / TILE_M)},${Math.floor((o.n - n) / TILE_M)}`;
  }

  /** Buildings belong to the tile of their centroid, trees to the tile they stand in. */
  private indexFeatures(): void {
    const push = (map: Map<string, number[]>, k: string, i: number) => {
      const list = map.get(k);
      if (list) list.push(i);
      else map.set(k, [i]);
    };
    this.data.buildings.forEach((b, i) => {
      const n = b.pts.length / 2;
      let e = 0;
      let nn = 0;
      for (let k = 0; k < n; k++) {
        e += b.pts[k * 2]!;
        nn += b.pts[k * 2 + 1]!;
      }
      push(this.buildingsByTile, this.tileKeyAt(e / n, nn / n), i);
    });
    const t = this.data.trees;
    for (let i = 0; i < t.length / 2; i++)
      push(this.treesByTile, this.tileKeyAt(t[i * 2]!, t[i * 2 + 1]!), i);
  }

  /** World coordinates of an LV95 point. */
  private wx(e: number): number {
    return e - this.originE;
  }
  private wz(n: number): number {
    return -(n - this.originN);
  }

  setOffset(offset: THREE.Vector3): void {
    this.root.position.set(-offset.x, 0, -offset.z);
  }

  setQuality(q: TerrainQuality): void {
    this.q = q;
    for (const t of this.tiles.values()) this.disposeTile(t);
    this.tiles.clear();
    this.holesDirty = true;
  }

  get tileCount(): number {
    return this.tiles.size;
  }

  /** Load/unload near tiles around the rider (LV95). Builds at most `maxBuilds` tiles per call. */
  update(e: number, n: number, maxBuilds = 1): void {
    const o = this.tileOrigin;
    const R = this.q.radius;
    const want = new Map<string, [number, number, number]>();
    const i0 = Math.floor((e - R - o.e) / TILE_M);
    const i1 = Math.floor((e + R - o.e) / TILE_M);
    const j0 = Math.floor((o.n - (n + R)) / TILE_M);
    const j1 = Math.floor((o.n - (n - R)) / TILE_M);
    for (let i = Math.max(0, i0); i <= Math.min(o.ni - 1, i1); i++)
      for (let j = Math.max(0, j0); j <= Math.min(o.nj - 1, j1); j++) {
        const ce = o.e + (i + 0.5) * TILE_M;
        const cn = o.n - (j + 0.5) * TILE_M;
        const d = Math.hypot(ce - e, cn - n);
        if (d <= R + TILE_M * 0.71) want.set(`${i},${j}`, [i, j, d]);
      }
    for (const [k, t] of this.tiles)
      if (!want.has(k)) {
        this.disposeTile(t);
        this.tiles.delete(k);
        this.holesDirty = true;
      }
    const missing = [...want.entries()].filter(([k]) => !this.tiles.has(k)).sort((a, b) => a[1][2] - b[1][2]);
    for (const [k, [i, j]] of missing.slice(0, maxBuilds)) {
      this.tiles.set(k, this.buildTile(k, i, j));
      this.holesDirty = true;
    }
    if (this.holesDirty) this.updateHoles();
  }

  private disposeTile(t: Tile): void {
    t.group.removeFromParent();
    for (const d of t.disposables) d.dispose();
  }

  // ---------------- near tiles ----------------

  private buildTile(k: string, ti: number, tj: number): Tile {
    const s = this.sampler;
    const cell = this.cell;
    const e0 = this.tileOrigin.e + ti * TILE_M;
    const n0 = this.tileOrigin.n - tj * TILE_M;
    const N = TILE_M / cell; // cells per side
    const V = N + 1;
    // Heights with one extra ring for seamless normals.
    const W = V + 2;
    const hs = new Float32Array(W * W);
    for (let j = -1; j <= V; j++)
      for (let i = -1; i <= V; i++)
        hs[(j + 1) * W + (i + 1)] = s.surface(e0 + i * cell, n0 - j * cell, this.flatR);

    const skirtCount = 4 * N;
    const vcount = V * V + skirtCount * 2;
    const pos = new Float32Array(vcount * 3);
    const nor = new Float32Array(vcount * 3);
    const col = new Float32Array(vcount * 3);
    const water = this.glints ? new Float32Array(vcount) : null;
    const tmp = new THREE.Color();
    const nrm = new THREE.Vector3();
    for (let j = 0; j < V; j++)
      for (let i = 0; i < V; i++) {
        const v = j * V + i;
        const e = e0 + i * cell;
        const n = n0 - j * cell;
        const h = hs[(j + 1) * W + (i + 1)]!;
        pos[v * 3] = this.wx(e);
        pos[v * 3 + 1] = h;
        pos[v * 3 + 2] = this.wz(n);
        const dx = hs[(j + 1) * W + (i + 2)]! - hs[(j + 1) * W + i]!;
        const dn = hs[j * W + (i + 1)]! - hs[(j + 2) * W + (i + 1)]!; // north minus south
        // world z = −N: d/dz = −d/dN
        nrm.set(-dx, 2 * cell, dn).normalize();
        nor[v * 3] = nrm.x;
        nor[v * 3 + 1] = nrm.y;
        nor[v * 3 + 2] = nrm.z;
        const noise = fbm(e / 90, n / 90, this.seed + 3);
        const cls = s.cover(e, n);
        if (water && cls === COVER.water) water[v] = 1;
        coverColor(cls, tmp, false, noise, h);
        // steep ground shows rock
        if (nrm.y < 0.72) tmp.lerp(C.rock, Math.min(0.7, (0.72 - nrm.y) * 3));
        col[v * 3] = tmp.r;
        col[v * 3 + 1] = tmp.g;
        col[v * 3 + 2] = tmp.b;
      }
    const idx: number[] = [];
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const a = j * V + i;
        const b = a + 1;
        const c = a + V;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    this.addSkirt(pos, nor, col, idx, V, V * V, SKIRT_NEAR);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (water) g.setAttribute('water', new THREE.BufferAttribute(water, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(g, this.terrainMat);
    mesh.receiveShadow = this.q.shadows;
    group.add(mesh);
    const disposables: { dispose(): void }[] = [g];

    // Trees where the map has forest; lone firs on open pastures (unless the map has its single trees).
    const R = rng(this.seed ^ Math.imul(ti + 1, 73856093) ^ Math.imul(tj + 1, 19349663));
    const realTrees = this.data.trees.length > 0;
    const mats: THREE.Matrix4[] = [];
    const tints: THREE.Color[] = [];
    const m = new THREE.Matrix4();
    const qt = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const NT = TILE_M / TREE_CELL;
    for (let j = 0; j < NT; j++)
      for (let i = 0; i < NT; i++) {
        const e = e0 + (i + R()) * TREE_CELL;
        const n = n0 - (j + R()) * TREE_CELL;
        const cls = s.cover(e, n);
        const p =
          cls === COVER.forest
            ? this.q.trees
            : cls === COVER.openForest
              ? this.q.trees * 0.35
              : realTrees
                ? 0
                : cls === COVER.open
                  ? 0.012
                  : cls === COVER.settlement
                    ? 0.03
                    : 0;
        if (p <= 0 || R() > p) continue;
        const road = s.road(e, n);
        if (road.dist < ROAD_HALF + 6) continue;
        const y = s.surface(e, n, this.flatR) - 0.4;
        const lone = cls !== COVER.forest;
        const hgt = lone ? 9 + R() * 9 : 14 + R() * 12;
        qt.setFromAxisAngle(up, R() * Math.PI * 2);
        m.compose(
          new THREE.Vector3(this.wx(e), y, this.wz(n)),
          qt,
          new THREE.Vector3(hgt * (0.8 + R() * 0.25), hgt, hgt * (0.8 + R() * 0.25)),
        );
        mats.push(m.clone());
        const shade = 0.75 + R() * 0.45;
        tints.push(new THREE.Color(shade * (R() < 0.25 ? 1.12 : 1), shade, shade * 0.95));
      }
    if (mats.length) {
      const inst = new THREE.InstancedMesh(this.treeGeo, this.treeMat, mats.length);
      mats.forEach((mm, k2) => {
        inst.setMatrixAt(k2, mm);
        inst.setColorAt(k2, tints[k2]!);
      });
      inst.castShadow = this.q.shadows;
      inst.computeBoundingSphere();
      group.add(inst);
      disposables.push({ dispose: () => inst.dispose() });
    }
    this.addRealTrees(k, group, disposables);
    this.addBuildings(k, group, disposables);
    this.root.add(group);
    return { key: k, group, disposables };
  }

  /** Single trees from the map (broadleaf: parks, gardens, orchards, avenues). */
  private addRealTrees(k: string, group: THREE.Group, disposables: { dispose(): void }[]): void {
    const list = this.treesByTile.get(k);
    if (!list?.length) return;
    const s = this.sampler;
    const t = this.data.trees;
    const m = new THREE.Matrix4();
    const qt = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const c = new THREE.Color();
    const keep: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    for (const i of list) {
      const e = t[i * 2]!;
      const n = t[i * 2 + 1]!;
      if (s.road(e, n).dist < ROAD_HALF + 2) continue;
      const R = rng(
        this.seed ^ Math.imul(Math.round(e * 10) | 0, 73856093) ^ Math.imul(Math.round(n * 10) | 0, 19349663),
      );
      const hgt = 7 + R() * 9;
      qt.setFromAxisAngle(up, R() * Math.PI * 2);
      m.compose(
        new THREE.Vector3(this.wx(e), s.surface(e, n, this.flatR) - 0.3, this.wz(n)),
        qt,
        new THREE.Vector3(hgt * (0.85 + R() * 0.3), hgt, hgt * (0.85 + R() * 0.3)),
      );
      const shade = 0.78 + R() * 0.4;
      c.setRGB(shade * (R() < 0.3 ? 1.1 : 0.95), shade, shade * 0.85);
      keep.push({ m: m.clone(), c: c.clone() });
    }
    if (!keep.length) return;
    const inst = new THREE.InstancedMesh(this.leafGeo, this.treeMat, keep.length);
    keep.forEach((x, k2) => {
      inst.setMatrixAt(k2, x.m);
      inst.setColorAt(k2, x.c);
    });
    inst.castShadow = this.q.shadows;
    inst.computeBoundingSphere();
    group.add(inst);
    disposables.push({ dispose: () => inst.dispose() });
  }

  /** Real buildings of this tile, merged into one mesh. */
  private addBuildings(k: string, group: THREE.Group, disposables: { dispose(): void }[]): void {
    const list = this.buildingsByTile.get(k);
    if (!list?.length) return;
    const s = this.sampler;
    const geo = buildingsGeometry(
      list.map((i) => this.data.buildings[i]!),
      {
        ground: (e, n) => s.surface(e, n, this.flatR),
        wx: (e) => this.wx(e),
        wz: (n) => this.wz(n),
      },
      this.seed,
      this.buildingStats,
    );
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, this.buildingMat);
    mesh.castShadow = this.q.shadows;
    mesh.receiveShadow = this.q.shadows;
    group.add(mesh);
    disposables.push(geo);
  }

  /** Vertical skirts along the four edges of a V×V vertex grid (vertices appended at `start`). */
  private addSkirt(
    pos: Float32Array,
    nor: Float32Array,
    col: Float32Array,
    idx: number[],
    V: number,
    start: number,
    depth: number,
  ): void {
    const ring: number[] = [];
    for (let i = 0; i < V - 1; i++) ring.push(i); // north edge, west → east
    for (let j = 0; j < V - 1; j++) ring.push(j * V + (V - 1)); // east edge, north → south
    for (let i = V - 1; i > 0; i--) ring.push((V - 1) * V + i); // south edge, east → west
    for (let j = V - 1; j > 0; j--) ring.push(j * V); // west edge, south → north
    let w = start;
    const top: number[] = [];
    const bottom: number[] = [];
    for (const v of ring) {
      for (const [k, dy] of [
        [w, 0],
        [w + 1, -depth],
      ] as const) {
        pos[k * 3] = pos[v * 3]!;
        pos[k * 3 + 1] = pos[v * 3 + 1]! + dy;
        pos[k * 3 + 2] = pos[v * 3 + 2]!;
        nor[k * 3] = nor[v * 3]!;
        nor[k * 3 + 1] = nor[v * 3 + 1]!;
        nor[k * 3 + 2] = nor[v * 3 + 2]!;
        col[k * 3] = col[v * 3]! * 0.8;
        col[k * 3 + 1] = col[v * 3 + 1]! * 0.8;
        col[k * 3 + 2] = col[v * 3 + 2]! * 0.8;
      }
      top.push(w);
      bottom.push(w + 1);
      w += 2;
    }
    for (let r = 0; r < ring.length; r++) {
      const a = top[r]!;
      const b = top[(r + 1) % ring.length]!;
      const c = bottom[r]!;
      const d = bottom[(r + 1) % ring.length]!;
      // double-sided via both windings (skirts are seen from outside and, through holes, from inside)
      idx.push(a, c, b, b, c, d, a, b, c, b, d, c);
    }
  }

  // ---------------- far blocks ----------------

  private buildBlocks(): void {
    const s = this.sampler;
    const far = this.data.far;
    const fe = gridExtent(far);
    const ne = gridExtent(this.data.near);
    const cE = (ne.minE + ne.maxE) / 2;
    const cN = (ne.minN + ne.maxN) / 2;
    const tmp = new THREE.Color();
    for (let be = fe.minE; be < fe.maxE - 1; be += BLOCK_M)
      for (let bn = fe.maxN; bn > fe.minN + 1; bn -= BLOCK_M) {
        const blockE1 = Math.min(fe.maxE, be + BLOCK_M);
        const blockS = Math.max(fe.minN, bn - BLOCK_M);
        // distance of the block from the near area decides its resolution
        const dx = Math.max(0, ne.minE - blockE1, be - ne.maxE);
        const dn = Math.max(0, ne.minN - bn, blockS - ne.maxN);
        const dist = Math.hypot(dx, dn);
        // Detailed terrain (50 m far grid) keeps 50 m facets for one more ring around the route.
        const fine = this.data.far.cell <= 50 ? 2500 : 0;
        const cell = dist <= fine ? 50 : dist < 5000 + fine ? 100 : 200;
        const cols = Math.round((blockE1 - be) / cell);
        const rows = Math.round((bn - blockS) / cell);
        const V = cols + 1;
        const VR = rows + 1;
        const ring = 2 * (cols + rows);
        const vcount = V * VR + ring * 2;
        const pos = new Float32Array(vcount * 3);
        const nor = new Float32Array(vcount * 3);
        const col = new Float32Array(vcount * 3);
        const water = this.glints ? new Float32Array(vcount) : null;
        const H = (e: number, n: number) => {
          const h = s.height(e, n);
          return s.cover(e, n) === COVER.forest ? h + 9 : h;
        };
        for (let j = 0; j < VR; j++)
          for (let i = 0; i < V; i++) {
            const v = j * V + i;
            const e = be + i * cell;
            const n = bn - j * cell;
            const h = H(e, n);
            pos[v * 3] = this.wx(e);
            pos[v * 3 + 1] = h;
            pos[v * 3 + 2] = this.wz(n);
            const ddx = H(e + cell, n) - H(e - cell, n);
            const ddn = H(e, n + cell) - H(e, n - cell);
            const nv = new THREE.Vector3(-ddx, 2 * cell, ddn).normalize();
            nor[v * 3] = nv.x;
            nor[v * 3 + 1] = nv.y;
            nor[v * 3 + 2] = nv.z;
            const cls = s.cover(e, n);
            if (water && cls === COVER.water) water[v] = 1;
            coverColor(cls, tmp, true, fbm(e / 400, n / 400, this.seed + 5), h);
            if (nv.y < 0.72) tmp.lerp(C.rock, Math.min(0.6, (0.72 - nv.y) * 2.5));
            col[v * 3] = tmp.r;
            col[v * 3 + 1] = tmp.g;
            col[v * 3 + 2] = tmp.b;
          }
        // full index list (cells), skirt appended once
        const cellIdx: number[] = [];
        for (let j = 0; j < rows; j++)
          for (let i = 0; i < cols; i++) {
            const a = j * V + i;
            cellIdx.push(a, a + V, a + 1, a + 1, a + V, a + V + 1);
          }
        const skirtIdx: number[] = [];
        this.addSkirtRect(pos, nor, col, skirtIdx, V, VR, V * VR, SKIRT_FAR);
        const full = new Uint32Array([...cellIdx, ...skirtIdx]);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        if (water) g.setAttribute('water', new THREE.BufferAttribute(water, 1));
        g.setIndex(new THREE.BufferAttribute(full.slice(), 1));
        g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, this.terrainMat);
        this.root.add(mesh);
        this.blocks.push({ mesh, cols, rows, cell, e0: be, n0: bn, full });
        void cE;
        void cN;
      }
  }

  /** Skirt around a rectangular V×VR grid. */
  private addSkirtRect(
    pos: Float32Array,
    nor: Float32Array,
    col: Float32Array,
    idx: number[],
    V: number,
    VR: number,
    start: number,
    depth: number,
  ): void {
    const ring: number[] = [];
    for (let i = 0; i < V - 1; i++) ring.push(i);
    for (let j = 0; j < VR - 1; j++) ring.push(j * V + (V - 1));
    for (let i = V - 1; i > 0; i--) ring.push((VR - 1) * V + i);
    for (let j = VR - 1; j > 0; j--) ring.push(j * V);
    let w = start;
    for (const v of ring) {
      for (const [k, dy] of [
        [w, 0],
        [w + 1, -depth],
      ] as const) {
        pos[k * 3] = pos[v * 3]!;
        pos[k * 3 + 1] = pos[v * 3 + 1]! + dy;
        pos[k * 3 + 2] = pos[v * 3 + 2]!;
        nor[k * 3 + 1] = 1;
        col[k * 3] = col[v * 3]!;
        col[k * 3 + 1] = col[v * 3 + 1]!;
        col[k * 3 + 2] = col[v * 3 + 2]!;
      }
      w += 2;
    }
    const n = ring.length;
    for (let r = 0; r < n; r++) {
      const a = start + 2 * r;
      const b = start + 2 * ((r + 1) % n);
      idx.push(a, a + 1, b, b, a + 1, b + 1, a, b, a + 1, b, b + 1, a + 1);
    }
  }

  /** Drop far-block cells whose centre lies inside a loaded near tile. */
  private updateHoles(): void {
    this.holesDirty = false;
    const o = this.tileOrigin;
    for (const b of this.blocks) {
      const be1 = b.e0 + b.cols * b.cell;
      const bs = b.n0 - b.rows * b.cell;
      let touches = false;
      for (const k of this.tiles.keys()) {
        const [i, j] = k.split(',').map(Number) as [number, number];
        const te = o.e + i * TILE_M;
        const tn = o.n - j * TILE_M;
        if (te < be1 && te + TILE_M > b.e0 && tn > bs && tn - TILE_M < b.n0) {
          touches = true;
          break;
        }
      }
      const geo = b.mesh.geometry;
      if (!touches) {
        if ((geo.index?.count ?? 0) !== b.full.length)
          geo.setIndex(new THREE.BufferAttribute(b.full.slice(), 1));
        continue;
      }
      const keep: number[] = [];
      const cellsTris = b.rows * b.cols * 6;
      for (let j = 0; j < b.rows; j++)
        for (let i = 0; i < b.cols; i++) {
          const ce = b.e0 + (i + 0.5) * b.cell;
          const cn = b.n0 - (j + 0.5) * b.cell;
          const ti = Math.floor((ce - o.e) / TILE_M);
          const tj = Math.floor((o.n - cn) / TILE_M);
          if (this.tiles.has(`${ti},${tj}`)) continue;
          const base = (j * b.cols + i) * 6;
          for (let q = 0; q < 6; q++) keep.push(b.full[base + q]!);
        }
      for (let q = cellsTris; q < b.full.length; q++) keep.push(b.full[q]!);
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(keep), 1));
    }
  }

  // ---------------- landmarks ----------------

  private buildLandmarks(): void {
    for (const l of this.data.landmarks) {
      if (l.kind !== 'antenna') continue;
      const geo = antennaTower();
      const mesh = new THREE.Mesh(geo, this.terrainMat);
      mesh.position.set(this.wx(l.e), this.sampler.height(l.e, l.n) - 1, this.wz(l.n));
      mesh.castShadow = this.q.shadows;
      this.root.add(mesh);
      this.landmarks.push(mesh);
    }
  }

  dispose(): void {
    for (const t of this.tiles.values()) this.disposeTile(t);
    this.tiles.clear();
    for (const b of this.blocks) b.mesh.geometry.dispose();
    for (const l of this.landmarks) (l as THREE.Mesh).geometry.dispose();
    this.treeGeo.dispose();
    this.leafGeo.dispose();
    this.terrainMat.dispose();
    this.treeMat.dispose();
    this.buildingMat.dispose();
    this.root.removeFromParent();
  }
}
