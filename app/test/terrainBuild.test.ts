import { describe, expect, it } from 'vitest';
import {
  buildTerrain,
  NEAR_MASK_M,
  planTerrain,
  TrackDistance,
  type TrackPoint,
} from '@/routes/terrain/build';
import { decodePng } from '@/routes/terrain/png';
import { COVER, gridCover, gridHeight, parseTerrain } from '@/world/terrain/data';
import { lv95ToWgs84 } from '@/routes/lv95';
import { VT_ZOOM } from '@/routes/terrain/features';
import { encodeTile } from './mvtEncode';

const height = (e: number, n: number) => 600 + (e - 2_570_000) * 0.02 + (n - 1_215_000) * 0.01;

async function deflate(data: Uint8Array, format: CompressionFormat): Promise<Uint8Array> {
  const s = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream(format));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

/** RGB PNG (filter 0) where pixel colour = fn(x, y). */
async function png(w: number, h: number, fn: (x: number, y: number) => [number, number, number]) {
  const raw = new Uint8Array(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(fn(x, y), y * (w * 3 + 1) + 1 + x * 3);
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    out.set(
      [...type].map((c) => c.charCodeAt(0)),
      4,
    );
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, w);
  new DataView(ihdr.buffer).setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', await deflate(raw, 'deflate')),
    chunk('IEND', new Uint8Array()),
  ];
  return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
}

/** Fractional z14 tile coordinates of an LV95 point. */
function tileXY(e: number, n: number) {
  const { lat, lon } = lv95ToWgs84(e, n);
  const z = 2 ** VT_ZOOM;
  const r = (lat * Math.PI) / 180;
  return { x: ((lon + 180) / 360) * z, y: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * z };
}

/**
 * Mock swisstopo: profile = analytic height; WMS = forest west of E 2 570 000, open land east of it; vector
 * tiles: only the tile holding `town` has content (a village filling the tile, one house and one tree 80 / 120 m
 * north of that point), all others are missing (404).
 */
function mockSwisstopo(town = { e: 2_570_000, n: 1_215_000 }) {
  const calls = { profile: 0, wms: 0, tiles: 0 };
  const tt = tileXY(town.e, town.n);
  const tx = Math.floor(tt.x);
  const ty = Math.floor(tt.y);
  const px = Math.round((tt.x - tx) * 4096);
  const py = Math.round((tt.y - ty) * 4096);
  const north = (m: number) => Math.round(py - m / 0.41);
  const fetcher = async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url);
    if (u.pathname.endsWith('/profile.json')) {
      calls.profile++;
      const coords = (JSON.parse(String(init?.body)) as { coordinates: [number, number][] }).coordinates;
      let dist = 0;
      return Response.json(
        coords.map(([e, n], i) => {
          if (i > 0) dist += Math.hypot(e - coords[i - 1]![0], n - coords[i - 1]![1]);
          return { dist, alts: { COMB: height(e, n) }, easting: e, northing: n };
        }),
      );
    }
    if (u.searchParams.get('REQUEST') === 'GetMap') {
      calls.wms++;
      const [minE, , maxE] = u.searchParams.get('BBOX')!.split(',').map(Number) as [number, number, number];
      const w = Number(u.searchParams.get('WIDTH'));
      const h = Number(u.searchParams.get('HEIGHT'));
      const body = await png(w, h, (x) =>
        minE + ((x + 0.5) / w) * (maxE - minE) < 2_570_000 ? [208, 255, 208] : [255, 247, 235],
      );
      return new Response(body as BodyInit, { headers: { 'Content-Type': 'image/png' } });
    }
    const vt = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(u.pathname);
    if (vt) {
      calls.tiles++;
      if (Number(vt[2]) !== tx || Number(vt[3]) !== ty) return new Response('', { status: 404 });
      const sq = (x: number, y: number, s: number): [number, number][] => [
        [x, y],
        [x + s, y],
        [x + s, y + s],
        [x, y + s],
        [x, y],
      ];
      const tile = encodeTile({
        landuse: { features: [{ type: 3, props: { class: 'residential' }, geometry: [sq(0, 0, 4096)] }] },
        place: {
          features: [{ type: 1, props: { class: 'village', name: 'Testdorf' }, geometry: [[[px, py]]] }],
        },
        building: {
          features: [{ type: 3, props: { class: '', render_height: 9 }, geometry: [sq(px, north(80), 24)] }],
        },
        landcover_pt: { features: [{ type: 1, props: { class: 'tree' }, geometry: [[[px, north(120)]]] }] },
      });
      return new Response(tile as BodyInit);
    }
    return new Response('not found', { status: 404 });
  };
  return { fetcher, calls };
}

/** An L-shaped track (10 m steps): 3 km east from (2 568 500, 1 215 000), then 6 km north. */
const track: TrackPoint[] = [
  ...Array.from({ length: 300 }, (_, i) => ({ e: 2_568_500 + i * 10, n: 1_215_000 })),
  ...Array.from({ length: 601 }, (_, i) => ({ e: 2_571_500, n: 1_215_000 + i * 10 })),
];

async function inflate(bytes: Uint8Array) {
  const s = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return parseTerrain(new Uint8Array(await new Response(s).arrayBuffer()));
}

describe('terrain build in the browser', () => {
  it('decodes PNGs', async () => {
    const p = await decodePng(await png(3, 2, (x, y) => [x * 10, y * 20, 7]));
    expect(p.width).toBe(3);
    expect(Array.from(p.rgba.subarray(4 * 4, 4 * 4 + 4))).toEqual([10, 20, 7, 255]);
  });

  it('distance field is close to the true distance', () => {
    const d = new TrackDistance(track, 2_566_000, 1_212_000, 2_574_000, 1_218_000);
    expect(d.at(2_569_000, 1_215_000)).toBeLessThan(80);
    expect(Math.abs(d.at(2_569_500, 1_217_000) - 2000)).toBeLessThan(150);
    expect(d.at(2_600_000, 1_215_000)).toBe(Infinity);
  });

  it('plans the finest grids that fit, coarser ones for a huge route', () => {
    const high = planTerrain(track)!;
    expect([high.detail, high.near.cell, high.far.cell, high.coverNear.cell]).toEqual(['high', 10, 50, 5]);
    expect(high.tiles.length).toBeGreaterThan(4);
    const plan = planTerrain(track, 'standard')!;
    expect(plan.near.cell).toBe(20);
    expect(plan.far.cell).toBe(100);
    expect(plan.coverNear.cell).toBe(10);
    expect(plan.tiles).toEqual([]);
    expect(plan.requests).toBeGreaterThan(10);
    expect(high.requests).toBeGreaterThan(plan.requests * 3);
    // 140 km diagonal across the country
    const long = Array.from({ length: 14_001 }, (_, i) => ({ e: 2_500_000 + i * 7, n: 1_120_000 + i * 7 }));
    const big = planTerrain(long)!;
    expect(big.far.cell).toBeGreaterThan(100);
    expect(big.near.cols * big.near.rows).toBeLessThanOrEqual(8_000_000);
    expect(planTerrain([{ e: 2_500_000, n: 1_100_000 }])).toBeNull();
  });

  it(
    'builds a terrain file the 3D world can read (heights, mask, land cover)',
    { timeout: 30_000 },
    async () => {
      const { fetcher, calls } = mockSwisstopo();
      const phases = new Set<string>();
      let last = 0;
      const bytes = await buildTerrain(track, {
        routeId: 'route-test',
        detail: 'standard',
        fetcher,
        retryDelayMs: 1,
        onProgress: (f, p) => {
          phases.add(p);
          expect(f).toBeGreaterThanOrEqual(last);
          last = f;
        },
      });
      expect(last).toBe(1);
      expect([...phases]).toEqual(['far', 'near', 'cover', 'pack']);
      expect(calls.profile).toBeGreaterThan(0);
      expect(calls.wms).toBeGreaterThan(0);
      const t = await inflate(bytes);
      expect(t.routeId).toBe('route-test');
      expect(t.near.cell).toBe(20);
      // fetched near the track (exact), filled from the far grid further away (still the same plane)
      expect(gridHeight(t.near, 2_569_000, 1_215_000)).toBeCloseTo(height(2_569_000, 1_215_000), 0);
      // > NEAR_MASK_M from both legs: not fetched, taken from the far grid
      expect(2_571_500 - 2_568_500).toBeGreaterThan(NEAR_MASK_M);
      expect(gridHeight(t.near, 2_568_500, 1_220_500)).toBeCloseTo(height(2_568_500, 1_220_500), 0);
      expect(gridHeight(t.far, 2_560_000, 1_220_000)).toBeCloseTo(height(2_560_000, 1_220_000), 0);
      expect(gridCover(t.coverNear, 2_569_000, 1_215_000)).toBe(COVER.forest);
      expect(gridCover(t.coverNear, 2_571_000, 1_215_000)).toBe(COVER.open);
      expect(gridCover(t.coverFar, 2_560_000, 1_215_000)).toBe(COVER.forest);
    },
  );

  it('adds buildings, single trees and town signs with the high detail', { timeout: 60_000 }, async () => {
    // 4 km due east through the mock village (it fills one ≈ 1.7 km tile around E 2 570 000)
    const line = Array.from({ length: 401 }, (_, i) => ({ e: 2_568_000 + i * 10, n: 1_215_000 }));
    const { fetcher, calls } = mockSwisstopo();
    const phases = new Set<string>();
    const bytes = await buildTerrain(line, {
      routeId: 'route-high',
      fetcher,
      retryDelayMs: 1,
      concurrency: 8,
      onProgress: (_f, p) => phases.add(p),
    });
    expect([...phases]).toEqual(['far', 'near', 'cover', 'features', 'pack']);
    expect(calls.tiles).toBeGreaterThan(1);
    const t = await inflate(bytes);
    expect([t.detail, t.near.cell, t.far.cell, t.coverNear.cell]).toEqual(['high', 10, 50, 5]);
    expect(t.buildings).toHaveLength(1);
    expect(t.buildings[0]!.h).toBe(9);
    expect(t.trees.length / 2).toBe(1);
    expect(t.towns.map((s) => `${s.kind} ${s.name}`)).toEqual(['enter Testdorf', 'leave Testdorf']);
    const [enter, leave] = t.towns;
    expect(enter!.d).toBeLessThan(2000);
    expect(leave!.d).toBeGreaterThan(2000);
    expect(leave!.d - enter!.d).toBeGreaterThan(800);
    expect(t.trackLengthM).toBeCloseTo(4000, 0);
  });

  it('retries swisstopo errors and gives up on client errors', { timeout: 30_000 }, async () => {
    const { fetcher } = mockSwisstopo();
    let fails = 2;
    const flaky = async (url: string, init?: RequestInit) => {
      if (fails-- > 0) return new Response('busy', { status: 503 });
      return fetcher(url, init);
    };
    await expect(
      buildTerrain(track, { routeId: 'r', detail: 'standard', fetcher: flaky, retryDelayMs: 1 }),
    ).resolves.toBeInstanceOf(Uint8Array);
    const broken = async () => new Response('bad', { status: 400 });
    await expect(
      buildTerrain(track, { routeId: 'r', detail: 'standard', fetcher: broken, retryDelayMs: 1 }),
    ).rejects.toThrow('swisstopo HTTP 400');
  });
});

describe('trimming start and end', async () => {
  const { trimGpx, cumulativeDistance, maxTrim } = await import('@/routes/trim');
  // 5 km due east along a parallel, ~10 m spacing, plus waypoints at home (start) and on the way
  const pts = Array.from({ length: 501 }, (_, i) => ({
    lat: 47,
    lon: 7.5 + (i * 10) / 75_900,
    ele: 500 + i,
  }));
  const gpx = {
    name: 'Feierabendrunde',
    points: pts,
    waypoints: [
      { name: 'Zuhause', lat: 47.0005, lon: 7.5 },
      { name: 'Brunnen', lat: 47.0005, lon: 7.5 + 2500 / 75_900 },
    ],
  };
  const total = cumulativeDistance(pts).at(-1)!;

  it('cuts the requested distance at both ends and drops waypoints near the cut-off parts', () => {
    const t = trimGpx(gpx, 400, 300);
    const len = cumulativeDistance(t.points).at(-1)!;
    expect(len).toBeCloseTo(total - 700, 0);
    expect(t.points[0]!.ele).toBeCloseTo(540, 0);
    expect(t.waypoints.map((w) => w.name)).toEqual(['Brunnen']);
    expect(trimGpx(gpx, 0, 0)).toBe(gpx);
  });

  it('keeps at least 500 m', () => {
    expect(maxTrim(total, 1000)).toBeCloseTo(total - 1500, 0);
    expect(() => trimGpx(gpx, total - 200, 0)).toThrow('zu wenig Strecke');
  });
});
