import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BUILDING_STYLES,
  buildingsGeometry,
  buildingsJob,
  createBuildingContext,
  type BuildingStats,
} from '@/world/terrain/buildings';
import { BUILDING_KIND, decodeBuildings, decodeTrees, type Building } from '@/world/terrain/data';

const E0 = 2_680_000;
const N0 = 1_220_000;
/** Flat ground at 420 m; world x = E − E0, z = −(N − N0). */
const frame = { ground: () => 420, wx: (e: number) => e - E0, wz: (n: number) => -(n - N0) };

function building(pts: [number, number][], h: number, kind: number = BUILDING_KIND.generic): Building {
  return { pts: new Float64Array(pts.flatMap(([e, n]) => [E0 + e, N0 + n])), h, minH: 0, kind };
}

const rect = (w: number, d: number, e = 0, n = 0): [number, number][] => [
  [e, n],
  [e + w, n],
  [e + w, n + d],
  [e, n + d],
];

/** Winding agrees with the stored normals, normals have unit length, nothing is NaN or out of range. */
function checkMesh(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const layer = g.getAttribute('layer');
  const idx = g.index!;
  const [a, b, c, n, m] = [0, 1, 2, 3, 4].map(() => new THREE.Vector3()) as [
    THREE.Vector3,
    THREE.Vector3,
    THREE.Vector3,
    THREE.Vector3,
    THREE.Vector3,
  ];
  for (let i = 0; i < idx.count; i += 3) {
    a.fromBufferAttribute(p, idx.getX(i));
    b.fromBufferAttribute(p, idx.getX(i + 1));
    c.fromBufferAttribute(p, idx.getX(i + 2));
    n.crossVectors(b.sub(a), c.sub(a));
    if (n.length() < 1e-4) continue;
    m.fromBufferAttribute(nor, idx.getX(i));
    expect(m.length()).toBeCloseTo(1, 1);
    expect(n.normalize().dot(m)).toBeGreaterThan(0.8);
  }
  for (const name of ['position', 'uv', 'layer'])
    expect((g.getAttribute(name).array as Float32Array).every(Number.isFinite)).toBe(true);
  for (let i = 0; i < layer.count; i++) expect(Math.floor(layer.getX(i)) % 32).toBeLessThan(24);
}

const bounds = (g: THREE.BufferGeometry) =>
  new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute);
const triangles = (g: THREE.BufferGeometry) => g.index!.count / 3;

describe('real buildings', () => {
  it('a rectangular house gets a pitched roof up to the mapped height, eaves and a plinth', () => {
    const stats: BuildingStats = { buildings: 0, gable: 0, triangles: 0 };
    const g = buildingsGeometry([building(rect(12, 9), 10)], frame, 1, stats, { lod: 1, style: 'house' })!;
    expect(stats).toMatchObject({ buildings: 1, gable: 1, triangles: triangles(g) });
    const box = bounds(g);
    expect(box.max.y).toBeCloseTo(430, 1);
    expect(box.min.y).toBeLessThan(420);
    expect(box.max.x).toBeGreaterThan(12.2);
    expect(box.max.x).toBeLessThan(13.5);
    checkMesh(g);
  });

  it('a long thin footprint is a low wall, not a house', () => {
    const stats: BuildingStats = { buildings: 0, gable: 0, triangles: 0 };
    const bent: [number, number][] = [
      [0, 0],
      [40, 0],
      [40, 20],
      [39.2, 20],
      [39.2, 0.8],
      [0, 0.8],
    ];
    const g = buildingsGeometry([building(bent, 16)], frame, 1, stats)!;
    expect(stats.gable).toBe(0);
    expect(bounds(g).max.y).toBeCloseTo(421.6, 1);
    checkMesh(g);
  });

  it('winding of the footprint does not matter', () => {
    const make = (pts: [number, number][]) =>
      buildingsGeometry([building(pts, 10)], frame, 1, undefined, { lod: 1, style: 'house' })!;
    const a = make(rect(12, 9));
    const b = make(rect(12, 9).reverse());
    checkMesh(b);
    expect(bounds(b).max.y).toBeCloseTo(bounds(a).max.y, 3);
    expect(triangles(b)).toBe(triangles(a));
  });

  it('every style gives a sound mesh within its budget at both levels of detail', () => {
    for (const style of BUILDING_STYLES)
      for (let seed = 0; seed < 12; seed++)
        for (const lod of [0, 1] as const) {
          const w = 9 + seed;
          const b = building(rect(w, 6 + seed * 0.7), style === 'churchTower' ? 30 : 8 + seed);
          const g = buildingsGeometry([b], frame, seed, undefined, { lod, style })!;
          checkMesh(g);
          const box = bounds(g);
          expect(box.min.y).toBeGreaterThan(418);
          expect(box.max.y).toBeLessThan(432 + b.h);
          expect(triangles(g), `${style} lod ${lod}`).toBeLessThan(lod ? 130 : 720);
        }
  });

  it('an L-shaped house gets intersecting roofs, a big block a flat one', () => {
    const stats: BuildingStats = { buildings: 0, gable: 0, triangles: 0 };
    const l: [number, number][] = [
      [0, 0],
      [18, 0],
      [18, 8],
      [8, 8],
      [8, 18],
      [0, 18],
    ];
    const g = buildingsGeometry([building(l, 10)], frame, 2, stats, { lod: 1, style: 'house' })!;
    expect(stats.gable).toBe(1);
    checkMesh(g);
    const flat = buildingsGeometry([building(rect(40, 30), 20)], frame, 2, stats, { style: 'office' })!;
    expect(stats.gable).toBe(1);
    checkMesh(flat);
  });

  it('styles are deterministic and vary', () => {
    const list = Array.from({ length: 60 }, (_, i) =>
      building(rect(8 + (i % 7), 7 + (i % 5), (i % 10) * 25, Math.floor(i / 10) * 25), 7 + (i % 6)),
    );
    const a = buildingsGeometry(list, frame, 5)!;
    const b = buildingsGeometry(list, frame, 5)!;
    expect(b.getAttribute('position').array).toEqual(a.getAttribute('position').array);
    const layers = new Set(Array.from(a.getAttribute('layer').array, (x) => Math.floor(x) % 32));
    expect(layers.size).toBeGreaterThan(10);
  });

  it('walls reach the lowest ground on a slope', () => {
    const slope = { ...frame, ground: (e: number) => 420 + (e - E0) * 0.3 };
    const g = buildingsGeometry([building(rect(12, 9), 10)], slope, 1, undefined, { style: 'house' })!;
    expect(bounds(g).min.y).toBeLessThan(420);
    checkMesh(g);
  });

  it('party walls get no eaves', () => {
    const pair = [building(rect(9, 12), 12), building(rect(9, 12, 9, 0), 12)];
    const g = buildingsGeometry([pair[0]!], frame, 3, undefined, {
      context: createBuildingContext(pair),
      lod: 1,
      style: 'oldTown',
    })!;
    expect(bounds(g).max.x).toBeLessThan(9.1);
    expect(bounds(g).min.x).toBeLessThan(-0.1);
  });

  it('builds a dense town in slices', () => {
    const list = Array.from({ length: 900 }, (_, i) =>
      building(rect(11, 9, (i % 30) * 18, Math.floor(i / 30) * 18), 10),
    );
    const job = buildingsJob(list, frame, 1, undefined, { lod: 0 });
    let steps = 0;
    let r = job.next();
    for (; !r.done; r = job.next()) steps++;
    expect(steps).toBeGreaterThan(3);
    expect(r.value!.index!.count).toBeGreaterThan(0);
  });

  it('decodes the delta-coded building and tree sections', () => {
    // two buildings and three trees, in decimetres relative to (E0, N0), y pointing south
    const b = new Int32Array([
      2, 3, 85, 0, 0, 10, -20, 100, 0, 0, 50, 4, 120, 30, 1, 200, 300, 40, 0, 0, 40, -40, 0,
    ]);
    const list = decodeBuildings(new Uint8Array(b.buffer), E0, N0);
    expect(list).toHaveLength(2);
    expect(list[0]!.h).toBeCloseTo(8.5, 6);
    expect(Array.from(list[0]!.pts)).toEqual([E0 + 1, N0 + 2, E0 + 11, N0 + 2, E0 + 11, N0 - 3]);
    expect(list[1]!.kind).toBe(BUILDING_KIND.worship);
    expect(list[1]!.minH).toBeCloseTo(3, 6);
    expect(list[1]!.pts.length).toBe(8);
    const t = decodeTrees(new Uint8Array(new Int32Array([3, 10, 10, 5, 0, -15, 20]).buffer), E0, N0);
    expect(Array.from(t)).toEqual([E0 + 1, N0 - 1, E0 + 1.5, N0 - 1, E0, N0 - 3]);
  });
});
