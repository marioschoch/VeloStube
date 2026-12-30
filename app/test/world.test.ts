import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { loadBuiltinRoute } from '@/routes/builtin/load';
import { RouteCourse } from '@/routes/course';
import { buildRoute } from '@/routes/pipeline';
import type { ProcessedRoute } from '@/routes/model';
import { FpsMeter } from '@/world/fps';
import { Obstacles } from '@/world/obstacles';
import { CoursePath } from '@/world/path';
import { PAVED, Place } from '@/world/place';
import { plantsJob } from '@/world/plants';
import { coarseIndex } from '@/world/propkit';
import { KEEP_BEHIND_M } from '@/world/quality';
import { analyseCourse, wantedChunks } from '@/world/retrace';
import { JobQueue } from '@/world/stream';
import { syntheticTerrain } from '@/world/synth';
import { COVER, inflateTerrain } from '@/world/terrain/data';
import { ROAD_HALF, TerrainSampler } from '@/world/terrain/sampler';
import { autoWeather } from '@/world/weather';

/** Somewhere outside Switzerland: hilly, winding, 12 km. */
function abroad(seed = 1): ProcessedRoute {
  const d: number[] = [];
  const e: number[] = [];
  const n: number[] = [];
  const ele: number[] = [];
  let x = 4_100_000;
  let y = 700_000;
  let a = seed;
  for (let i = 0; i <= 1200; i++) {
    d.push(i * 10);
    e.push(x);
    n.push(y);
    ele.push(300 + 150 * (1 - Math.cos(i / 160)));
    a += Math.sin(i / 37) * 0.035;
    x += Math.cos(a) * 10;
    y += Math.sin(a) * 10;
  }
  return buildRoute({
    id: `abroad-${seed}`,
    name: 'Abroad',
    d,
    e,
    n,
    ele,
    step: 10,
    total: 12_000,
    loop: false,
    waypoints: [],
    source: 'gpx',
  });
}

describe('landscape for imported routes', () => {
  it('follows the altitude of the track and is the same every time', async () => {
    const route = abroad();
    const a = await syntheticTerrain(route);
    const s = new TerrainSampler(a, route);
    let worst = 0;
    for (let i = 20; i < route.points.length - 20; i += 7) {
      const p = route.points[i]!;
      worst = Math.max(worst, Math.abs(s.height(p.x, p.z) - p.y));
    }
    expect(worst).toBeLessThan(2.5);
    const again = await syntheticTerrain(abroad());
    expect(again.buildings.length).toBe(a.buildings.length);
    expect([...again.trees.slice(0, 40)]).toEqual([...a.trees.slice(0, 40)]);
  });

  it('is varied: villages, woods and open land', async () => {
    const route = abroad(2);
    const t = await syntheticTerrain(route);
    const s = new TerrainSampler(t, route);
    const seen = new Set<number>();
    for (const p of route.points)
      for (const off of [-120, -40, 40, 120]) seen.add(s.cover(p.x + off, p.z + off));
    expect(seen.has(COVER.forest)).toBe(true);
    expect(seen.size).toBeGreaterThanOrEqual(3);
    expect(t.buildings.length).toBeGreaterThan(20);
  });
});

describe('plants beside the road', () => {
  it('leave the pavement free wherever the road is drawn with one', async () => {
    const route = await loadBuiltinRoute('builtin-zugersee')!;
    const file = new URL('../src/routes/builtin/zugersee.terrain.bin', import.meta.url);
    const data = await inflateTerrain(new Uint8Array(readFileSync(file)));
    const sampler = new TerrainSampler(data, route);
    const layout = analyseCourse(route);
    const path = new CoursePath(new RouteCourse(route), layout);
    const { originE, originN } = route.meta;
    const place = new Place(
      path,
      layout,
      sampler,
      new Obstacles(data.buildings),
      (e, n) => sampler.height(e, n),
      originE,
      originN,
      7,
    );
    let inTown = 0;
    let onPavement = 0;
    for (let d = 0; d < 9000; d += 50) {
      const job = plantsJob(place, d, d + 50, 20, 12);
      let r = job.next();
      while (!r.done) r = job.next();
      for (const plant of r.value) {
        // the road where the plant stands
        let best = Infinity;
        let town = 0;
        for (let k = d - 5; k <= d + 55; k += 0.5) {
          const c = path.pose(k);
          const dist = Math.hypot(c.x - plant.x, c.z - plant.z);
          if (dist < best) [best, town] = [dist, place.town(c.x, c.z)];
        }
        if (town <= 0.35) continue;
        inTown++;
        if (best < ROAD_HALF + PAVED) onPavement++;
      }
    }
    expect(inTown).toBeGreaterThan(50);
    expect(onPavement).toBe(0);
  });
});

describe('streaming', () => {
  it('keeps only what lies ahead, and a camera length behind', () => {
    const layout = analyseCourse(abroad());
    for (const dir of [1, -1] as const) {
      const at = 6_000;
      const want = wantedChunks(layout, at, 420, 100, 120, KEEP_BEHIND_M, dir);
      expect(want.length).toBeLessThanOrEqual(7);
      for (const k of want) {
        const far = dir > 0 ? k * 100 - at : at - (k + 1) * 100;
        const behind = dir > 0 ? at - (k + 1) * 100 : k * 100 - at;
        expect(far).toBeLessThanOrEqual(420);
        expect(behind).toBeLessThanOrEqual(KEEP_BEHIND_M);
      }
    }
  });

  it('works in small time slices, most urgent job first', () => {
    const q = new JobQueue();
    const log: string[] = [];
    const job = function* (name: string) {
      for (let i = 0; i < 3; i++) {
        log.push(name);
        yield;
      }
    };
    q.add('later', 200, job('later'));
    q.add('now', 1, job('now'));
    while (q.size) q.run(5);
    expect(log.indexOf('now')).toBe(0);
    expect(log).toHaveLength(6);
  });
});

describe('frame rate governor', () => {
  const second = (m: FpsMeter, fps: number, scale: number, min: number) => {
    let out = null;
    for (let i = 0; i <= fps; i++) out = m.tick(1 / fps, 5, scale, min) ?? out;
    return out;
  };
  it('lowers the resolution first, the preset only at the lowest resolution', () => {
    const m = new FpsMeter();
    let scale = 1;
    let asked = 0;
    for (let i = 0; i < 30 && !asked; i++) {
      const a = second(m, 28, scale, 0.6);
      if (a?.scale !== undefined) scale = a.scale;
      if (a?.downgrade) {
        expect(scale).toBeCloseTo(0.6, 2);
        asked++;
      }
    }
    expect(asked).toBe(1);
  });
  it('gives resolution back when there is room, and leaves a smooth ride alone', () => {
    const m = new FpsMeter();
    let scale = 0.7;
    for (let i = 0; i < 90; i++) scale = second(m, 60, scale, 0.6)?.scale ?? scale;
    expect(scale).toBe(1);
    expect(second(m, 60, 1, 0.6)).toBeNull();
  });
});

it('automatic weather is shared, mostly fine, and never snow', () => {
  const seen: Record<string, number> = {};
  for (let seed = 0; seed < 400; seed++) {
    const w = autoWeather(seed * 7919, 3000);
    expect(autoWeather(seed * 7919, 3001)).toBe(w);
    seen[w] = (seen[w] ?? 0) + 1;
  }
  for (let seed = 0; seed < 100; seed++) expect(['rain', 'fog']).not.toContain(autoWeather(seed, 10));
  expect(seen.snow).toBeUndefined();
  expect((seen.sunny ?? 0) + (seen.clear ?? 0)).toBeGreaterThan(180);
  expect(seen.rain).toBeGreaterThan(5);
});

it('coarse index keeps the shape with far fewer triangles', () => {
  const g = new THREE.SphereGeometry(1, 40, 30);
  const c = coarseIndex(g, 0.3);
  expect(c.count).toBeGreaterThan(150);
  expect(c.count).toBeLessThan(g.index!.count / 4);
  const pos = g.getAttribute('position');
  let max = 0;
  for (let i = 0; i < c.count; i++) max = Math.max(max, pos.getY(c.getX(i)));
  expect(max).toBeGreaterThan(0.8);
});
