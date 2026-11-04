import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { COVER, gridCover, gridHeight, parseTerrain } from '@/world/terrain/data';
import { flatRadius, TerrainSampler } from '@/world/terrain/sampler';
import { processBuiltin } from '@/routes/builtin/load';
import type { BuiltinRouteData } from '@/routes/builtin/types';
import { RouteCourse } from '@/routes/course';
import { wgs84ToLv95 } from '@/routes/lv95';

const dir = join(process.cwd(), 'src', 'routes', 'builtin');
const data = JSON.parse(readFileSync(join(dir, 'chasseral.route.json'), 'utf8')) as BuiltinRouteData;
const terrain = parseTerrain(
  new Uint8Array(inflateRawSync(readFileSync(join(dir, 'chasseral.terrain.bin')))),
);
const route = processBuiltin(data);

describe('built-in route Nods – Chasseral – Nods', () => {
  it('is the GPX track from Nods up the Chasseral and back with swisstopo elevations', () => {
    expect(route.id).toBe('builtin-chasseral');
    expect(route.meta.name).toBe('Nods – Chasseral – Nods');
    expect(route.meta.builtin).toBe(true);
    expect(route.meta.elevationSource).toBe('swisstopo');
    expect(route.meta.distanceM / 1000).toBeGreaterThan(21);
    expect(route.meta.distanceM / 1000).toBeLessThan(21.9);
    // starts and finishes in Nods, but is ridden once (out-and-back, not a loop)
    expect(route.meta.loop).toBe(false);
    const first = route.points[0]!;
    const last = route.points[route.points.length - 1]!;
    expect(Math.hypot(first.x - last.x, first.z - last.z)).toBeLessThan(5);
    const top = Math.max(...route.points.map((p) => p.y));
    expect(top).toBeGreaterThan(1580);
    expect(top).toBeLessThan(1610);
    expect(first.y).toBeGreaterThan(880);
    expect(first.y).toBeLessThan(920);
    expect(route.meta.ascentM).toBeGreaterThan(650);
    expect(route.meta.ascentM).toBeLessThan(800);
    // the climbs are all on the way up
    expect(route.climbs.length).toBeGreaterThan(0);
    for (const c of route.climbs) expect(c.endD).toBeLessThan(route.meta.distanceM / 2 + 100);
    expect(route.waypoints.map((w) => w.name)).toEqual(['Nods', 'Chasseral']);
    // 10 m points, grades within the clamp
    for (const p of route.points) expect(Math.abs(p.grade)).toBeLessThanOrEqual(25);
  });

  it('plays as a course', () => {
    const c = new RouteCourse(route);
    expect(c.sample(0).y).toBeCloseTo(route.points[0]!.y, 3);
    expect(c.sample(c.length + 100).d).toBe(c.length);
  });
});

describe('terrain file', () => {
  it('decodes grids that cover the route', () => {
    expect(terrain.routeId).toBe('builtin-chasseral');
    for (const p of route.points.filter((_, i) => i % 50 === 0)) {
      const h = gridHeight(terrain.near, p.x, p.z);
      expect(h).not.toBeNull();
      // the 20 m model and the road profile agree within a few metres
      expect(Math.abs(h! - p.y)).toBeLessThan(15);
      expect(gridCover(terrain.coverNear, p.x, p.z)).not.toBeNull();
    }
    expect(terrain.far.cell).toBe(100);
    expect(terrain.landmarks[0]?.kind).toBe('antenna');
  });

  it('knows Lake Biel and the forests', () => {
    // Lake Biel near La Neuveville / Ligerz
    const lake = wgs84ToLv95(47.085, 7.16);
    expect(gridCover(terrain.coverFar, lake.e, lake.n)).toBe(COVER.water);
    expect(gridHeight(terrain.far, lake.e, lake.n)!).toBeCloseTo(429, -1);
    const forest = terrain.coverNear.c.filter((c) => c === COVER.forest).length / terrain.coverNear.c.length;
    expect(forest).toBeGreaterThan(0.2);
  });
});

describe('terrain sampler', () => {
  const s = new TerrainSampler(terrain, route);
  it('flattens the road corridor to just under the road', () => {
    const R = flatRadius(10);
    for (const p of route.points.filter((_, i) => i % 97 === 0)) {
      expect(s.road(p.x, p.z).dist).toBeLessThan(0.5);
      expect(s.surface(p.x, p.z, R)).toBeCloseTo(p.y - 0.15, 1);
      // a few metres to the side it is still flat
      expect(s.surface(p.x + 3, p.z, R)).toBeLessThan(p.y + 0.5);
    }
  });

  it('returns the elevation model away from the road', () => {
    const far = { e: route.meta.originE + 6000, n: route.meta.originN + 6000 };
    expect(s.road(far.e, far.n).dist).toBe(Infinity);
    expect(s.surface(far.e, far.n, 17)).toBeCloseTo(s.height(far.e, far.n), 6);
  });
});
