// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { lv95ToWgs84, wgs84ToLv95 } from '@/routes/lv95';
import { parseGpx } from '@/routes/gpx';
import {
  computeGrades,
  detectClimbs,
  gaussianFilter,
  medianFilter,
  resample,
  smoothElevation,
} from '@/routes/geometry';
import { CHUNK_POINTS, mapProfile } from '@/routes/elevation';
import { importGpx } from '@/routes/pipeline';
import { DEMO_CLIMB, demoRoute } from '@/routes/demo';
import { RouteCourse } from '@/routes/course';
import { db } from '@/db/db';

const fixture = (name: string) => readFileSync(join(process.cwd(), 'test', 'fixtures', name), 'utf8');

describe('LV95 conversion against swisstopo REFRAME reference points', () => {
  // Official values from geodesy.geo.admin.ch/reframe/wgs84tolv95 (PROTOCOLS.md §7.3)
  const ref = [
    { lon: 8.72994167, lat: 46.04413056, e: 2699957.018, n: 1099999.328 },
    { lon: 7.43958333, lat: 46.95240556, e: 2600072.389, n: 1200147.056 },
    { lon: 8.54226, lat: 47.37174, e: 2683354.25, n: 1247352.58 },
    { lon: 7.65, lat: 46.0, e: 2616374.321, n: 1094293.261 },
  ];
  it('forward within 2 m', () => {
    for (const r of ref) {
      const p = wgs84ToLv95(r.lat, r.lon);
      expect(Math.abs(p.e - r.e)).toBeLessThan(2);
      expect(Math.abs(p.n - r.n)).toBeLessThan(2);
    }
  });
  it('inverse round-trips to ~1 cm', () => {
    for (const r of ref) {
      const p = wgs84ToLv95(r.lat, r.lon);
      const back = lv95ToWgs84(p.e, p.n);
      expect(back.lat).toBeCloseTo(r.lat, 7);
      expect(back.lon).toBeCloseTo(r.lon, 7);
    }
  });
});

describe('GPX parsing', () => {
  it('reads tracks, names and named waypoints', () => {
    const g = parseGpx(fixture('seeland-loop.gpx'));
    expect(g.name).toBe('Seeland Testschlaufe');
    expect(g.points.length).toBe(161);
    expect(g.points[0]!.ele).toBeCloseTo(440, 0);
    expect(g.waypoints.map((w) => w.name)).toContain('Gemüsefeld');
  });
  it('falls back to rte/rtept', () => {
    const g = parseGpx(fixture('climb-route.gpx'));
    expect(g.name).toBe('Testanstieg');
    expect(g.points).toHaveLength(51);
    expect(g.points[0]!.ele).toBeUndefined();
  });
  it('rejects invalid files', () => {
    expect(() => parseGpx('<kml/>')).toThrow();
    expect(() => parseGpx('<gpx><trk><trkseg><trkpt lat="1" lon="1"/></trkseg></trk></gpx>')).toThrow();
  });
});

describe('resampling and smoothing', () => {
  it('resamples uniformly at ≈10 m with the exact end', () => {
    const r = resample([
      { e: 0, n: 0, ele: 0 },
      { e: 1004, n: 0, ele: 100 },
    ]);
    expect(r.total).toBe(1004);
    expect(r.d).toHaveLength(101); // round(100.4) = 100 segments
    expect(r.step).toBeCloseTo(10.04, 6);
    expect(r.d.at(-1)).toBe(1004);
    expect(r.ele[50]).toBeCloseTo(50, 6);
  });
  it('loops drop the duplicated closing point', () => {
    const sq = [
      { e: 0, n: 0 },
      { e: 100, n: 0 },
      { e: 100, n: 100 },
      { e: 0, n: 100 },
    ];
    const r = resample(sq, 10, true);
    expect(r.total).toBe(400);
    expect(r.d).toHaveLength(40);
    expect(r.e[0]).toBe(0);
  });
  it('median removes a spike, gaussian keeps a linear ramp', () => {
    const m = medianFilter([1, 1, 50, 1, 1]);
    expect(m[2]).toBe(1);
    const ramp = Array.from({ length: 50 }, (_, i) => i);
    const g = gaussianFilter(ramp, 3);
    expect(g[25]).toBeCloseTo(25, 6);
  });
  it('grade over ±25 m, clamped to ±25 %', () => {
    const h = Array.from({ length: 100 }, (_, i) => i * 10 * 0.06); // 6 %
    const g = computeGrades(h, 10);
    expect(g[50]).toBeCloseTo(6, 6);
    const steep = Array.from({ length: 100 }, (_, i) => i * 10 * 0.5);
    expect(computeGrades(steep, 10)[50]).toBe(25);
  });
  it('detects climbs ≥ 500 m at ≥ 3 %', () => {
    // 1 km flat, 2 km at 6 %, 1 km flat, 300 m at 8 % (too short), 1 km flat
    const h: number[] = [];
    let z = 500;
    for (let i = 0; i < 530; i++) {
      const d = i * 10;
      const g = d >= 1000 && d < 3000 ? 0.06 : d >= 4000 && d < 4300 ? 0.08 : 0;
      h.push(z);
      z += g * 10;
    }
    const d = h.map((_, i) => i * 10);
    const climbs = detectClimbs(d, smoothElevation(h));
    expect(climbs).toHaveLength(1);
    expect(climbs[0]!.lengthM).toBeGreaterThan(1700);
    expect(climbs[0]!.avgGradePct).toBeGreaterThan(5);
    expect(climbs[0]!.avgGradePct).toBeLessThan(7);
  });
});

describe('import pipeline', () => {
  beforeEach(async () => {
    await db.routes.clear();
    await db.elevationCache.clear();
  });

  it('imports a Swiss loop with swisstopo elevations in ≤ 2000-point chunks and caches them', async () => {
    const calls: { url: string; n: number }[] = [];
    const fetcher = async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { coordinates: [number, number][] };
      calls.push({ url, n: body.coordinates.length });
      // Fake DEM: height depends on northing
      let acc = 0;
      const out = body.coordinates.map((c, i, arr) => {
        if (i > 0) acc += Math.hypot(c[0] - arr[i - 1]![0], c[1] - arr[i - 1]![1]);
        return {
          dist: acc,
          alts: { COMB: 500 + (c[1] - 1_190_000) / 100, DTM2: 0, DTM25: 0 },
          easting: c[0],
          northing: c[1],
        };
      });
      return new Response(JSON.stringify(out), {
        status: 203,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const steps: string[] = [];
    const r = await importGpx(fixture('seeland-loop.gpx'), { fetcher, onProgress: (s) => steps.push(s) });
    expect(r.elevationSource).toBe('swisstopo');
    expect(r.route.meta.loop).toBe(true);
    expect(r.route.meta.distanceM).toBeGreaterThan(5000);
    expect(calls.every((c) => c.n <= CHUNK_POINTS)).toBe(true);
    expect(calls[0]!.url).toContain('sr=2056');
    expect(calls[0]!.url).toContain('distinct_points=true');
    expect(new Set(steps)).toEqual(new Set(['parse', 'project', 'resample', 'elevation', 'smooth', 'save']));
    // points carry everything the world needs
    const p = r.route.points[10]!;
    expect(p).toHaveProperty('d');
    expect(p.x).toBeGreaterThan(2_500_000);
    expect(p.z).toBeGreaterThan(1_190_000);
    expect(p.lat).toBeCloseTo(46.98, 1);
    expect(Math.abs(p.grade)).toBeLessThanOrEqual(25);
    expect(r.route.waypoints.map((w) => w.name)).toEqual(['Gemüsefeld']); // far-away waypoint dropped
    expect(await db.routes.get(r.route.id)).toBeDefined();
    // second import hits the cache
    const n = calls.length;
    await importGpx(fixture('seeland-loop.gpx'), { fetcher });
    expect(calls.length).toBe(n);
  });

  it('falls back to GPX elevations when swisstopo fails', async () => {
    const fetcher = async () => new Response('boom', { status: 500 });
    const r = await importGpx(fixture('seeland-loop.gpx'), { fetcher, save: false });
    expect(r.elevationSource).toBe('gpx');
    expect(r.warnings.join(' ')).toContain('swisstopo');
    const ys = r.route.points.map((p) => p.y);
    expect(Math.min(...ys)).toBeGreaterThan(430);
    expect(Math.max(...ys)).toBeLessThan(470);
  });

  it('retries through the Worker proxy on a network/CORS error', async () => {
    const urls: string[] = [];
    const fetcher = async (url: string, init?: RequestInit) => {
      urls.push(url);
      if (url.startsWith('https://')) throw new TypeError('Failed to fetch');
      const body = JSON.parse(String(init?.body)) as { coordinates: [number, number][] };
      let acc = 0;
      return new Response(
        JSON.stringify(
          body.coordinates.map((c, i, arr) => {
            if (i > 0) acc += Math.hypot(c[0] - arr[i - 1]![0], c[1] - arr[i - 1]![1]);
            return { dist: acc, alts: { COMB: 700 }, easting: c[0], northing: c[1] };
          }),
        ),
      );
    };
    const r = await importGpx(fixture('climb-route.gpx'), { fetcher, save: false });
    expect(r.elevationSource).toBe('swisstopo');
    expect(urls.some((u) => u.startsWith('/api/elevation'))).toBe(true);
    expect(r.route.meta.loop).toBe(false);
  });

  it('mapProfile interpolates by service distance', () => {
    const prof = [
      { dist: 0, alts: { COMB: 100 }, easting: 0, northing: 0 },
      { dist: 10, alts: { COMB: 110 }, easting: 0, northing: 0 },
      { dist: 30, alts: { COMB: 130 }, easting: 0, northing: 0 },
    ];
    expect(mapProfile(prof, [0, 5, 20, 30])).toEqual([100, 105, 120, 130]);
  });
});

describe('demo route', () => {
  it('is a closed loop with one 2 km climb and continuous elevation', () => {
    const r = demoRoute();
    expect(r.meta.loop).toBe(true);
    expect(r.meta.distanceM).toBeGreaterThan(9000);
    expect(r.climbs.length).toBeGreaterThanOrEqual(1);
    const big = r.climbs.reduce((a, b) => (b.gainM > a.gainM ? b : a));
    expect(big.lengthM).toBeGreaterThan(1500);
    expect(big.lengthM).toBeLessThan(2600);
    expect(big.gainM).toBeGreaterThan(DEMO_CLIMB.gainM * 0.8);
    const c = new RouteCourse(r);
    const a = c.sample(r.meta.distanceM - 1);
    const b = c.sample(1);
    expect(Math.abs(a.y - b.y)).toBeLessThan(1);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(5);
    expect(c.sample(r.meta.distanceM + 100).d).toBeCloseTo(100, 6);
  });
});
