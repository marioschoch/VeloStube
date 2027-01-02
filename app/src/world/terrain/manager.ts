/**
 * Streamed terrain (SPEC §9.2):
 * - ground tiles: 200 m squares at half the elevation grid spacing in front of the rider, road corridor carved in;
 * - far blocks: 4 km squares over the whole far grid at 50 / 100 / 200 m by distance from the rider, with holes
 *   where ground tiles are loaded and skirts so level changes never show sky.
 * Everything is built in small steps by the shared job queue and freed as soon as the rider has passed.
 * Meshes live in route coordinates (x = E − E0, z = −(N − N0)); the root follows the world offset.
 */
import * as THREE from 'three';
import type { Build, JobQueue } from '../stream';
import { needed, type View } from '../view';
import { COVER, gridExtent, type TerrainData } from './data';
import { groundMaterial } from './ground';
import { flatRadius, meshCell, type TerrainSampler } from './sampler';

export const TILE_M = 200;
const BLOCK_M = 4000;
const SKIRT_NEAR = 12;
const SKIRT_FAR = 70;
/** Far meshes stand in for the forest canopy (m). */
const CANOPY_M = 9;

export interface TerrainQuality {
  groundRadius: number;
  farLod: [number, number];
  shadows: boolean;
}

interface Tile {
  mesh: THREE.Mesh;
  i: number;
  j: number;
}

interface Block {
  key: string;
  e0: number;
  n0: number;
  mesh: THREE.Mesh | null;
  /** Facet size of the current mesh / of the one being built. */
  cell: number;
  building: number;
  /** Triangles of the grid (without skirt), 6 indices per cell, row by row. */
  full: Uint32Array | null;
  skirtFrom: number;
}

/** Vertex buffers of a grid mesh with a skirt around it. */
class GridBuffers {
  readonly pos: Float32Array;
  readonly nor: Int8Array;
  readonly surf: Uint8Array;
  readonly aux: Uint8Array;
  constructor(readonly count: number) {
    this.pos = new Float32Array(count * 3);
    this.nor = new Int8Array(count * 4);
    this.surf = new Uint8Array(count * 4);
    this.aux = new Uint8Array(count * 4);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 4, true));
    g.setAttribute('surf', new THREE.BufferAttribute(this.surf, 4, true));
    g.setAttribute('aux', new THREE.BufferAttribute(this.aux, 4, true));
    return g;
  }
  copy(from: number, to: number, dy: number): void {
    for (let k = 0; k < 3; k++) this.pos[to * 3 + k] = this.pos[from * 3 + k]!;
    this.pos[to * 3 + 1]! += dy;
    for (let k = 0; k < 4; k++) {
      this.nor[to * 4 + k] = this.nor[from * 4 + k]!;
      this.surf[to * 4 + k] = this.surf[from * 4 + k]!;
      this.aux[to * 4 + k] = this.aux[from * 4 + k]!;
    }
  }
}

/** Border vertices of a V × V grid, clockwise. */
function border(V: number): number[] {
  const ring: number[] = [];
  for (let i = 0; i < V - 1; i++) ring.push(i);
  for (let j = 0; j < V - 1; j++) ring.push(j * V + (V - 1));
  for (let i = V - 1; i > 0; i--) ring.push((V - 1) * V + i);
  for (let j = V - 1; j > 0; j--) ring.push(j * V);
  return ring;
}

/** Cell (column, row) that the r-th piece of the skirt belongs to, in the order of `border`. */
export function borderCell(r: number, N: number): [number, number] {
  const k = r % N;
  if (r < N) return [k, 0];
  if (r < 2 * N) return [N - 1, k];
  if (r < 3 * N) return [N - 1 - k, N - 1];
  return [0, N - 1 - k];
}

/** Grid cells, then a skirt whose lower vertices start at V·V. */
function gridIndex(V: number): { index: Uint32Array; skirtFrom: number } {
  const N = V - 1;
  const ring = border(V);
  const index = new Uint32Array(N * N * 6 + ring.length * 6);
  let q = 0;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const a = j * V + i;
      index.set([a, a + V, a + 1, a + 1, a + V, a + V + 1], q);
      q += 6;
    }
  const skirtFrom = q;
  for (let r = 0; r < ring.length; r++) {
    const s = (r + 1) % ring.length;
    const a = ring[r]!;
    const b = ring[s]!;
    const c = V * V + r;
    const d = V * V + s;
    index.set([a, b, c, b, d, c], q);
    q += 6;
  }
  return { index, skirtFrom };
}

export class TerrainManager {
  readonly root = new THREE.Group();
  private readonly tiles = new Map<string, Tile>();
  private readonly blocks: Block[] = [];
  private readonly origin: { e: number; n: number; ni: number; nj: number };
  /** Cells per tile side and their size (m). */
  private readonly N: number;
  private readonly cell: number;
  readonly flatR: number;
  /** All tiles share one index buffer (same topology). */
  private readonly tileIndex: THREE.BufferAttribute;
  private readonly tileRing: number[];
  private holes = new Set<Block>();

  constructor(
    readonly sampler: TerrainSampler,
    data: TerrainData,
    private readonly originE: number,
    private readonly originN: number,
    private q: TerrainQuality,
    private readonly jobs: JobQueue,
  ) {
    this.N = Math.max(8, Math.round(TILE_M / meshCell(data)));
    this.cell = TILE_M / this.N;
    this.flatR = flatRadius(this.cell);
    const V = this.N + 1;
    this.tileIndex = new THREE.BufferAttribute(new Uint16Array(gridIndex(V).index), 1);
    this.tileRing = border(V);
    const ne = gridExtent(data.near);
    this.origin = {
      e: ne.minE,
      n: ne.maxN,
      ni: Math.floor((ne.maxE - ne.minE) / TILE_M + 1e-6),
      nj: Math.floor((ne.maxN - ne.minN) / TILE_M + 1e-6),
    };
    // Blocks start on the tile raster, so their 50 m cells line up with the ground tiles that replace them.
    const fe = gridExtent(data.far);
    const e0 = this.origin.e - Math.ceil((this.origin.e - fe.minE) / BLOCK_M) * BLOCK_M;
    const n0 = this.origin.n + Math.ceil((fe.maxN - this.origin.n) / BLOCK_M) * BLOCK_M;
    for (let e = e0; e < fe.maxE - BLOCK_M / 4; e += BLOCK_M)
      for (let n = n0; n > fe.minN + BLOCK_M / 4; n -= BLOCK_M)
        if (e + BLOCK_M > fe.minE + BLOCK_M / 4 && n - BLOCK_M < fe.maxN - BLOCK_M / 4)
          this.blocks.push({
            key: `far:${e},${n}`,
            e0: e,
            n0: n,
            mesh: null,
            cell: 0,
            building: 0,
            full: null,
            skirtFrom: 0,
          });
  }

  setOffset(offset: THREE.Vector3): void {
    this.root.position.set(-offset.x, 0, -offset.z);
  }

  setQuality(q: TerrainQuality): void {
    this.q = q;
    for (const t of this.tiles.values()) t.mesh.receiveShadow = q.shadows;
  }

  get tileCount(): number {
    return this.tiles.size;
  }

  /** True once every block around the rider has some mesh: the landscape has no gaps. */
  get complete(): boolean {
    return this.blocks.every((b) => b.mesh);
  }

  /** Height of the drawn ground (fine tile lattice, carved road included). */
  surface(e: number, n: number): number {
    return this.sampler.surface(e, n, this.flatR);
  }

  update(v: View): void {
    const o = this.origin;
    const R = this.q.groundRadius;
    const center = (i: number, j: number) => [o.e + (i + 0.5) * TILE_M, o.n - (j + 0.5) * TILE_M] as const;
    for (const [k, t] of this.tiles) {
      const [ce, cn] = center(t.i, t.j);
      if (needed(v, ce, cn, TILE_M, R, 40)) continue;
      this.disposeTile(t);
      this.tiles.delete(k);
      this.markHoles(t.i, t.j);
    }
    const i0 = Math.max(0, Math.floor((v.e - R - o.e) / TILE_M));
    const i1 = Math.min(o.ni - 1, Math.floor((v.e + R - o.e) / TILE_M));
    const j0 = Math.max(0, Math.floor((o.n - (v.n + R)) / TILE_M));
    const j1 = Math.min(o.nj - 1, Math.floor((o.n - (v.n - R)) / TILE_M));
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = `${i},${j}`;
        const jobKey = `ground:${k}`;
        const [ce, cn] = center(i, j);
        const want = needed(v, ce, cn, TILE_M, R);
        if (this.tiles.has(k)) continue;
        const d = Math.hypot(ce - v.e, cn - v.n);
        if (!want) this.jobs.cancel(jobKey);
        else if (this.jobs.has(jobKey)) this.jobs.setPriority(jobKey, d);
        else this.jobs.add(jobKey, d, this.buildTile(k, i, j));
      }
    this.updateBlocks(v);
    for (const b of this.holes) this.cutHoles(b);
    this.holes.clear();
  }

  private disposeTile(t: Tile): void {
    t.mesh.removeFromParent();
    // the index belongs to all tiles
    t.mesh.geometry.setIndex(null);
    t.mesh.geometry.dispose();
  }

  // ---------------- ground tiles ----------------

  private *buildTile(key: string, ti: number, tj: number): Build {
    const s = this.sampler;
    const { N, cell } = this;
    const V = N + 1;
    const W = V + 2;
    const e0 = this.origin.e + ti * TILE_M;
    const n0 = this.origin.n - tj * TILE_M;
    // one extra ring of heights for seamless normals
    const hs = new Float32Array(W * W);
    const road = new Float32Array(W * W);
    for (let j = -1; j <= V; j++) {
      for (let i = -1; i <= V; i++) {
        const e = e0 + i * cell;
        const n = n0 - j * cell;
        const hit = s.road(e, n);
        const k = (j + 1) * W + (i + 1);
        hs[k] = s.surface(e, n, this.flatR, undefined, hit);
        road[k] = hit.dist;
      }
      if (j % 6 === 0) yield;
    }
    const b = new GridBuffers(V * V + this.tileRing.length);
    for (let j = 0; j < V; j++) {
      for (let i = 0; i < V; i++) {
        const v = j * V + i;
        const k = (j + 1) * W + (i + 1);
        const e = e0 + i * cell;
        const n = n0 - j * cell;
        b.pos[v * 3] = e - this.originE;
        b.pos[v * 3 + 1] = hs[k]!;
        b.pos[v * 3 + 2] = -(n - this.originN);
        const nx = -(hs[k + 1]! - hs[k - 1]!);
        const nz = hs[k - W]! - hs[k + W]!; // north minus south
        const len = Math.hypot(nx, 2 * cell, nz);
        b.nor[v * 4] = (nx / len) * 127;
        b.nor[v * 4 + 1] = ((2 * cell) / len) * 127;
        b.nor[v * 4 + 2] = (nz / len) * 127;
        this.surfaceWeights(b, v, e, n, cell * 0.5, (2 * cell) / len, hs[k]!);
        b.aux[v * 4 + 1] = 255 * Math.max(0, Math.min(1, (10 - road[k]!) / 4));
      }
      if (j % 10 === 9) yield;
    }
    this.tileRing.forEach((v, r) => b.copy(v, V * V + r, -SKIRT_NEAR));
    const g = b.geometry();
    g.setIndex(this.tileIndex);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, groundMaterial());
    mesh.receiveShadow = this.q.shadows;
    this.root.add(mesh);
    this.tiles.set(key, { mesh, i: ti, j: tj });
    this.markHoles(ti, tj);
  }

  /** Land cover is a class per grid cell: average a few samples so borders blend over a cell. */
  private surfaceWeights(
    b: GridBuffers,
    v: number,
    e: number,
    n: number,
    r: number,
    up: number,
    altitude: number,
  ): void {
    const s = this.sampler;
    const w = b.surf;
    let forest = 0;
    let town = 0;
    let rock = 0;
    let water = 0;
    for (let k = 0; k < 5; k++) {
      const c = s.cover(e + (k === 1 ? r : k === 2 ? -r : 0), n + (k === 3 ? r : k === 4 ? -r : 0));
      const f = k === 0 ? 2 : 1;
      if (c === COVER.forest) forest += f;
      else if (c === COVER.openForest) forest += f * 0.45;
      else if (c === COVER.settlement) town += f;
      else if (c === COVER.rock) rock += f;
      else if (c === COVER.water) water += f;
    }
    w[v * 4] = (forest * 255) / 6;
    w[v * 4 + 1] = (town * 255) / 6;
    w[v * 4 + 2] = (rock * 255) / 6;
    w[v * 4 + 3] = (water * 255) / 6;
    b.aux[v * 4] = up > 0.992 && altitude < 850 ? 255 : up > 0.985 && altitude < 850 ? 128 : 0;
  }

  // ---------------- far blocks ----------------

  private updateBlocks(v: View): void {
    const [near, mid] = this.q.farLod;
    for (const b of this.blocks) {
      const de = Math.max(0, b.e0 - v.e, v.e - (b.e0 + BLOCK_M));
      const dn = Math.max(0, b.n0 - BLOCK_M - v.n, v.n - b.n0);
      const d = Math.hypot(de, dn);
      let cell = d < near ? 50 : d < mid ? 100 : 200;
      // refine early, coarsen late
      if (b.cell && cell > b.cell && d < (b.cell === 50 ? near : mid) * 1.25) cell = b.cell;
      if (cell === b.cell || cell === b.building) continue;
      b.building = cell;
      // a missing block is a hole in the world: those first
      this.jobs.add(b.key, (b.mesh ? 1200 : 150) + d * 0.2, this.buildBlock(b, cell));
    }
  }

  private *buildBlock(b: Block, cell: number): Build {
    const s = this.sampler;
    const N = BLOCK_M / cell;
    const V = N + 1;
    const W = V + 2;
    const hs = new Float32Array(W * W);
    const cv = new Uint8Array(W * W);
    for (let j = -1; j <= V; j++) {
      for (let i = -1; i <= V; i++) {
        const e = b.e0 + i * cell;
        const n = b.n0 - j * cell;
        const k = (j + 1) * W + (i + 1);
        const c = s.cover(e, n);
        cv[k] = c;
        hs[k] = s.height(e, n) + (c === COVER.forest ? CANOPY_M : 0);
      }
      if (j % 3 === 0) yield;
    }
    const ring = border(V);
    const buf = new GridBuffers(V * V + ring.length);
    for (let j = 0; j < V; j++) {
      for (let i = 0; i < V; i++) {
        const v = j * V + i;
        const k = (j + 1) * W + (i + 1);
        buf.pos[v * 3] = b.e0 + i * cell - this.originE;
        buf.pos[v * 3 + 1] = hs[k]!;
        buf.pos[v * 3 + 2] = -(b.n0 - j * cell - this.originN);
        const nx = -(hs[k + 1]! - hs[k - 1]!);
        const nz = hs[k - W]! - hs[k + W]!;
        const len = Math.hypot(nx, 2 * cell, nz);
        const up = (2 * cell) / len;
        buf.nor[v * 4] = (nx / len) * 127;
        buf.nor[v * 4 + 1] = up * 127;
        buf.nor[v * 4 + 2] = (nz / len) * 127;
        const c = cv[k]!;
        buf.surf[v * 4] = c === COVER.forest ? 255 : c === COVER.openForest ? 115 : 0;
        buf.surf[v * 4 + 1] = c === COVER.settlement ? 255 : 0;
        buf.surf[v * 4 + 2] = c === COVER.rock ? 255 : 0;
        buf.surf[v * 4 + 3] = c === COVER.water ? 255 : 0;
        buf.aux[v * 4] = up > 0.99 && hs[k]! < 850 ? 255 : 0;
        buf.aux[v * 4 + 2] = 255;
      }
      if (j % 8 === 7) yield;
    }
    ring.forEach((v, r) => buf.copy(v, V * V + r, -SKIRT_FAR));
    const { index, skirtFrom } = gridIndex(V);
    const g = buf.geometry();
    g.setIndex(new THREE.BufferAttribute(index.slice(), 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, groundMaterial());
    if (b.mesh) {
      b.mesh.removeFromParent();
      b.mesh.geometry.dispose();
    }
    this.root.add(mesh);
    b.mesh = mesh;
    b.cell = cell;
    b.building = 0;
    b.full = index;
    b.skirtFrom = skirtFrom;
    this.cutHoles(b);
  }

  private markHoles(ti: number, tj: number): void {
    const e = this.origin.e + (ti + 0.5) * TILE_M;
    const n = this.origin.n - (tj + 0.5) * TILE_M;
    for (const b of this.blocks)
      if (e > b.e0 && e < b.e0 + BLOCK_M && n < b.n0 && n > b.n0 - BLOCK_M) this.holes.add(b);
  }

  /** Leave out the far cells that loaded ground tiles cover (rewrites the index in place). */
  private cutHoles(b: Block): void {
    const geo = b.mesh?.geometry;
    if (!geo?.index || !b.full) return;
    const N = BLOCK_M / b.cell;
    const per = b.cell / TILE_M;
    const ti0 = Math.round((b.e0 - this.origin.e) / TILE_M);
    const tj0 = Math.round((this.origin.n - b.n0) / TILE_M);
    const out = geo.index.array as Uint32Array;
    let q = 0;
    for (let j = 0; j < N; j++) {
      const tj = tj0 + Math.floor(j * per);
      for (let i = 0; i < N; i++) {
        if (this.tiles.has(`${ti0 + Math.floor(i * per)},${tj}`)) continue;
        const base = (j * N + i) * 6;
        for (let k = 0; k < 6; k++) out[q++] = b.full[base + k]!;
      }
    }
    // The skirt too: where ground tiles lie on the border of the block it would stand across the road as a wall.
    for (let r = 0; r < 4 * N; r++) {
      const [i, j] = borderCell(r, N);
      if (this.tiles.has(`${ti0 + Math.floor(i * per)},${tj0 + Math.floor(j * per)}`)) continue;
      const base = b.skirtFrom + r * 6;
      for (let k = 0; k < 6; k++) out[q++] = b.full[base + k]!;
    }
    geo.index.needsUpdate = true;
    geo.setDrawRange(0, q);
  }

  dispose(): void {
    for (const t of this.tiles.values()) this.disposeTile(t);
    this.tiles.clear();
    for (const b of this.blocks) b.mesh?.geometry.dispose();
    this.root.removeFromParent();
  }
}
