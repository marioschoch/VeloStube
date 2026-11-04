import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildingsGeometry, type BuildingStats } from '@/world/terrain/buildings';
import { BUILDING_KIND, decodeBuildings, decodeTrees, type Building } from '@/world/terrain/data';

const E0 = 2_680_000;
const N0 = 1_220_000;
/** Flat ground at 420 m; world x = E − E0, z = −(N − N0). */
const frame = { ground: () => 420, wx: (e: number) => e - E0, wz: (n: number) => -(n - N0) };

function building(pts: [number, number][], h: number, kind: number = BUILDING_KIND.generic): Building {
  return { pts: new Float64Array(pts.flatMap(([e, n]) => [E0 + e, N0 + n])), h, minH: 0, kind };
}

/** Every triangle's normal must point away from the footprint centre (walls) or upwards (roofs). */
function checkOutward(g: THREE.BufferGeometry, cx: number, cz: number) {
  const p = g.getAttribute('position');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    n.crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
    const mid = a.clone().add(b).add(c).divideScalar(3);
    const out = new THREE.Vector3(mid.x - cx, 0, mid.z - cz);
    if (Math.abs(n.y) > 0.3) expect(n.y).toBeGreaterThan(0);
    else expect(n.dot(out)).toBeGreaterThan(0);
  }
}

describe('real buildings', () => {
  it('a rectangular house gets walls with window bands and a gable roof with eaves', () => {
    const stats: BuildingStats = { buildings: 0, gable: 0, triangles: 0 };
    // 12 × 9 m house, 10 m to the ridge, counter-clockwise
    const g = buildingsGeometry(
      [
        building(
          [
            [0, 0],
            [12, 0],
            [12, 9],
            [0, 9],
          ],
          10,
        ),
      ],
      frame,
      1,
      stats,
    )!;
    expect(stats.gable).toBe(1);
    const box = new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute);
    expect(box.max.y).toBeCloseTo(430, 3);
    expect(box.min.y).toBeLessThan(420); // walls reach below the ground
    // eaves stick out 0.6 m beyond the walls
    expect(box.max.x).toBeCloseTo(12.6, 3);
    checkOutward(g, 6, -4.5);
    // colours: at least wall, window and roof tones
    const col = g.getAttribute('color');
    const tones = new Set<string>();
    for (let i = 0; i < col.count; i++) tones.add(`${col.getX(i).toFixed(3)},${col.getY(i).toFixed(3)}`);
    expect(tones.size).toBeGreaterThanOrEqual(3);
  });

  it('winding of the footprint does not matter', () => {
    const cw = buildingsGeometry(
      [
        building(
          [
            [0, 9],
            [12, 9],
            [12, 0],
            [0, 0],
          ],
          10,
        ),
      ],
      frame,
      1,
    )!;
    checkOutward(cw, 6, -4.5);
  });

  it('an L-shaped or tall building gets a flat roof at its full height', () => {
    const stats: BuildingStats = { buildings: 0, gable: 0, triangles: 0 };
    const l = building(
      [
        [0, 0],
        [20, 0],
        [20, 8],
        [8, 8],
        [8, 20],
        [0, 20],
      ],
      14,
    );
    const tower = building(
      [
        [30, 0],
        [45, 0],
        [45, 15],
        [30, 15],
      ],
      40,
      BUILDING_KIND.highRise,
    );
    const g = buildingsGeometry([l, tower], frame, 2, stats)!;
    expect(stats.gable).toBe(0);
    expect(stats.buildings).toBe(2);
    const p = g.getAttribute('position');
    let roofTris = 0;
    for (let i = 0; i < p.count; i += 3)
      if (p.getY(i) === p.getY(i + 1) && p.getY(i) === p.getY(i + 2) && p.getY(i) > 425) roofTris++;
    // L: 6 corners → 4 triangles; tower: 2
    expect(roofTris).toBe(6);
    const box = new THREE.Box3().setFromBufferAttribute(p as THREE.BufferAttribute);
    expect(box.max.y).toBeCloseTo(460, 3);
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
