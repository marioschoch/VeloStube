import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { COVER, gridCover, gridHeight, parseTerrain } from '@/world/terrain/data';
import { flatRadius, meshCell, TerrainSampler } from '@/world/terrain/sampler';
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
    expect(terrain.far.cell).toBe(50);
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

describe('built-in route Rund um den Zugersee (detailed terrain)', () => {
  const zData = JSON.parse(readFileSync(join(dir, 'zugersee.route.json'), 'utf8')) as BuiltinRouteData;
  const z = processBuiltin(zData);
  const zt = parseTerrain(new Uint8Array(inflateRawSync(readFileSync(join(dir, 'zugersee.terrain.bin')))));

  it('is a 36 km loop around the lake from Zug with swisstopo elevations', () => {
    expect(z.id).toBe('builtin-zugersee');
    expect(z.meta.loop).toBe(true);
    expect(z.meta.distanceM / 1000).toBeGreaterThan(35.8);
    expect(z.meta.distanceM / 1000).toBeLessThan(36.8);
    const ys = z.points.map((p) => p.y);
    // lake level 413.6 m; the highest point is above Immensee
    expect(Math.min(...ys)).toBeGreaterThan(412);
    expect(Math.max(...ys)).toBeLessThan(460);
    expect(z.meta.ascentM).toBeGreaterThan(120);
    expect(z.meta.ascentM).toBeLessThan(330);
    expect(z.waypoints.map((w) => w.name)).toEqual(['Zug', 'Walchwil', 'Arth', 'Immensee', 'Risch', 'Cham']);
    // underpasses and bridges were repaired: no steep fake ramps on a lakeside road
    for (const p of z.points) expect(Math.abs(p.grade)).toBeLessThan(14);
  });

  it('ships the finer grids, buildings and single trees', () => {
    expect(zt.routeId).toBe('builtin-zugersee');
    expect(zt.detail).toBe('high');
    expect(zt.near.cell).toBe(10);
    expect(zt.far.cell).toBe(50);
    expect(zt.coverNear.cell).toBe(5);
    expect(meshCell(zt)).toBe(5);
    expect(meshCell(terrain)).toBe(5);
    expect(terrain.detail).toBe('high');
    expect(terrain.buildings.length).toBeGreaterThan(300);
    expect(zt.buildings.length).toBeGreaterThan(10_000);
    expect(zt.trees.length / 2).toBeGreaterThan(15_000);
    for (const b of zt.buildings.slice(0, 500)) {
      expect(b.pts.length / 2).toBeGreaterThanOrEqual(3);
      expect(b.h).toBeGreaterThan(1.9);
      expect(b.h).toBeLessThan(120);
    }
    // the lake: water at 413.6 m between Zug and Walchwil
    const lake = wgs84ToLv95(47.13, 8.49);
    expect(gridCover(zt.coverNear, lake.e, lake.n)).toBe(COVER.water);
    expect(gridHeight(zt.near, lake.e, lake.n)!).toBeCloseTo(413.6, 0);
  });

  it('has the old town of Zug and keeps buildings and trees off the road', () => {
    const zug = wgs84ToLv95(47.1663, 8.5155);
    const near = zt.buildings.filter((b) => Math.hypot(b.pts[0]! - zug.e, b.pts[1]! - zug.n) < 300);
    expect(near.length).toBeGreaterThan(50);
    const s = new TerrainSampler(zt, z);
    for (const b of zt.buildings.filter((_, i) => i % 7 === 0))
      for (let k = 0; k < b.pts.length / 2; k++)
        expect(s.road(b.pts[k * 2]!, b.pts[k * 2 + 1]!).dist).toBeGreaterThan(4);
    for (let i = 0; i < zt.trees.length / 2; i += 11)
      expect(s.road(zt.trees[i * 2]!, zt.trees[i * 2 + 1]!).dist).toBeGreaterThan(4.5);
  });
});

describe('town signs of the built-in routes', () => {
  it('Chasseral: leave Nods on the way up, enter it again on the way down', () => {
    expect(terrain.towns.map((t) => `${t.kind} ${t.name}`)).toEqual(['leave Nods', 'enter Nods']);
    expect(terrain.towns[0]!.d).toBeGreaterThan(300);
    expect(terrain.towns[0]!.d).toBeLessThan(900);
    expect(terrain.towns[1]!.d).toBeGreaterThan(terrain.trackLengthM - 900);
  });

  it('Zugersee: every village on the shore, entered before it is left', () => {
    const zt = parseTerrain(new Uint8Array(inflateRawSync(readFileSync(join(dir, 'zugersee.terrain.bin')))));
    const names = new Set(zt.towns.map((t) => t.name));
    for (const n of ['Zug', 'Walchwil', 'Arth', 'Immensee', 'Risch', 'Buonas', 'Cham'])
      expect(names).toContain(n);
    // the loop starts and ends in Zug: first a leave sign, last an enter sign
    expect(zt.towns[0]).toMatchObject({ name: 'Zug', kind: 'leave' });
    expect(zt.towns.at(-1)).toMatchObject({ name: 'Zug', kind: 'enter' });
    for (let i = 1; i < zt.towns.length; i++)
      expect(zt.towns[i]!.d).toBeGreaterThanOrEqual(zt.towns[i - 1]!.d);
  });
});
