import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { processBuiltin } from '@/routes/builtin/load';
import { LANDMARK_ROUTES, loadLandmarks } from '@/world/landmarks';
import { borderCell } from '@/world/terrain/manager';

const dir = join(process.cwd(), 'src', 'routes', 'builtin');

describe.each(LANDMARK_ROUTES)('landmarks of %s', (id) => {
  it('stand close to the route but not on it, and stay light', async () => {
    const file = `${id.replace('builtin-', '')}.route.json`;
    const route = processBuiltin(JSON.parse(readFileSync(join(dir, file), 'utf8')));
    const list = await loadLandmarks(id);
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(new Set(list.map((l) => l.name)).size).toBe(list.length);
    let total = 0;
    for (const l of list) {
      const dist = Math.min(...route.points.map((p) => Math.hypot(p.x - l.e, p.z - l.n)));
      expect(dist, `${l.name}: distance to the route`).toBeLessThan(2500);
      const o = l.build();
      const size = new THREE.Box3().setFromObject(o);
      let tris = 0;
      o.traverse((x) => {
        const g = (x as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (!g) return;
        const pos = g.getAttribute('position');
        for (const v of pos.array) if (!Number.isFinite(v)) throw new Error(`${l.name}: broken vertex`);
        tris += (g.index?.count ?? pos.count) / 3;
      });
      total += tris;
      expect(tris, `${l.name}: triangles`).toBeLessThan(12_000);
      expect(size.max.y, `${l.name}: height`).toBeGreaterThan(1);
      if (l.overRoad) continue;
      // no vertex below 5 m height over the road (half width 3 m)
      const turn = Math.PI - THREE.MathUtils.degToRad(l.facing);
      o.rotation.y = turn;
      o.updateMatrixWorld(true);
      const near = route.points.filter((p) => Math.hypot(p.x - l.e, p.z - l.n) < 250);
      const v = new THREE.Vector3();
      o.traverse((x) => {
        const pos = ((x as THREE.Mesh).geometry as THREE.BufferGeometry | undefined)?.getAttribute(
          'position',
        );
        if (!pos) return;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(x.matrixWorld);
          if (v.y > 5) continue;
          for (const p of near) {
            const d = Math.hypot(p.x - (l.e + v.x), p.z - (l.n - v.z));
            if (d < 4) throw new Error(`${l.name} stands on the road at ${Math.round(p.d)} m`);
          }
        }
      });
    }
    expect(total).toBeLessThan(40_000);
  });
});

it('every piece of the far terrain skirt belongs to a border cell of its side', () => {
  const N = 5;
  const sides = [0, 1, 2, 3].map((s) => Array.from({ length: N }, (_, k) => borderCell(s * N + k, N)));
  expect(sides[0]!.every(([, j]) => j === 0)).toBe(true);
  expect(sides[1]!.every(([i]) => i === N - 1)).toBe(true);
  expect(sides[2]!.every(([, j]) => j === N - 1)).toBe(true);
  expect(sides[3]!.every(([i]) => i === 0)).toBe(true);
  for (const s of sides) expect(new Set(s.map(String)).size).toBe(N);
});
