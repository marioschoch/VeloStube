/**
 * Features of the 'high' terrain detail from the swisstopo base-map vector tiles (swissTLM3D, SPEC §8.5):
 * real buildings (footprints with heights), single trees, and town signs (Ortstafeln) where the route enters and
 * leaves a built-up area, named after the nearest locality.
 *
 * Town signs are derived, not surveyed (no open data has the real sign positions): built-up = the base map's
 * residential and similar land use; small gaps (a stream, a field between two blocks) are bridged and short
 * stretches ignored; the name is the nearest city / town / village (hamlets only when much closer).
 */
import { BUILDING_KIND, type TownSign } from '@/world/terrain/data';
import { lv95ToWgs84, wgs84ToLv95 } from '../lv95';
import { decodeTile } from './mvt';

export type { TownSign };

export const VECTOR_TILES_URL =
  'https://vectortiles{s}.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/{z}/{x}/{y}.pbf';
export const VT_ZOOM = 14;
export const BUILDING_RADIUS_M = 1300;
export const TREE_RADIUS_M = 900;
/** Buildings and trees keep this clearance (m) from the track centreline (road half-width 2.5 m + margin). */
const BUILDING_ROAD_CLEAR = 4.5;
const TREE_ROAD_CLEAR = 5;
/** Building classes of the base map that are not free-standing buildings. */
const SKIP_BUILDING_CLASSES = new Set(['underground', 'roof', 'construction']);
/** Land use that counts as built-up for town signs. */
const SETTLEMENT_CLASSES = new Set(['residential', 'school', 'college', 'university', 'hospital']);
const PLACE_CLASSES: Record<string, number> = { city: 1, town: 1, village: 1, hamlet: 2.5 };

// Town-sign rules (m).
/** Built-up stretches closer than this along the track are one stretch. */
const TOWN_GAP_M = 300;
/** Shorter built-up stretches get no signs. */
const TOWN_MIN_M = 250;
/** A different locality inside one stretch must last this long to get its own signs. */
const TOWN_PART_MIN_M = 400;
/** Same locality again after less than this: no leave/enter in between. */
const TOWN_REJOIN_M = 800;
/** Localities further than this (weighted, hamlets × 2.5) from the track don't name a stretch. */
const PLACE_RADIUS_M = 1500;
/** Track start / end this close to a stretch: the route starts / ends in town (no sign there). */
const TOWN_EDGE_M = 50;

export interface En {
  e: number;
  n: number;
}

export interface RawBuilding {
  pts: En[];
  h: number;
  minH: number;
  kind: number;
}

export interface Place extends En {
  name: string;
  cls: string;
}

/** A built-up area: rings in LV95 (exterior and holes, even-odd). */
export interface Settlement {
  rings: En[][];
  minE: number;
  minN: number;
  maxE: number;
  maxN: number;
}

// ---------- tile math ----------

function tileToWgs84(z: number, x: number, y: number) {
  const n = 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { lat, lon };
}

function wgs84ToTile(z: number, lat: number, lon: number) {
  const n = 2 ** z;
  const r = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n,
  };
}

export function tileUrl(x: number, y: number): string {
  return VECTOR_TILES_URL.replace('{s}', String((x + y) % 5))
    .replace('{z}', String(VT_ZOOM))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

/** Tiles over an LV95 box that come within `radius` of the track (corners and centre tested). */
export function tilesFor(
  box: { minE: number; minN: number; maxE: number; maxN: number },
  coarseDist: (e: number, n: number) => number,
  radius: number,
): [number, number][] {
  const sw = lv95ToWgs84(box.minE, box.minN);
  const ne = lv95ToWgs84(box.maxE, box.maxN);
  const t0 = wgs84ToTile(VT_ZOOM, ne.lat, sw.lon);
  const t1 = wgs84ToTile(VT_ZOOM, sw.lat, ne.lon);
  const out: [number, number][] = [];
  for (let x = Math.floor(t0.x); x <= Math.floor(t1.x); x++)
    for (let y = Math.floor(t0.y); y <= Math.floor(t1.y); y++) {
      const probes: [number, number][] = [
        [x, y],
        [x + 1, y],
        [x, y + 1],
        [x + 1, y + 1],
        [x + 0.5, y + 0.5],
      ];
      const near = probes.some(([tx, ty]) => {
        const w = tileToWgs84(VT_ZOOM, tx, ty);
        const c = wgs84ToLv95(w.lat, w.lon);
        return coarseDist(c.e, c.n) < radius;
      });
      if (near) out.push([x, y]);
    }
  return out;
}

// ---------- geometry ----------

/** Exact distance to the track (points ≤ ~10 m apart) via a 50 m spatial hash; Infinity beyond ~50 m. */
export class TrackIndex {
  private readonly map = new Map<number, number[]>();
  private static readonly B = 50;

  constructor(private readonly track: En[]) {
    const B = TrackIndex.B;
    for (let s = 0; s < track.length - 1; s++) {
      const a = track[s]!;
      const b = track[s + 1]!;
      for (let i = Math.floor(Math.min(a.e, b.e) / B); i <= Math.floor(Math.max(a.e, b.e) / B); i++)
        for (let j = Math.floor(Math.min(a.n, b.n) / B); j <= Math.floor(Math.max(a.n, b.n) / B); j++) {
          const k = TrackIndex.key(i, j);
          let list = this.map.get(k);
          if (!list) this.map.set(k, (list = []));
          list.push(s);
        }
    }
  }

  private static key(i: number, j: number): number {
    return i * 1_000_003 + j;
  }

  dist(e: number, n: number): number {
    const B = TrackIndex.B;
    let best = Infinity;
    const bi = Math.floor(e / B);
    const bj = Math.floor(n / B);
    for (let i = bi - 1; i <= bi + 1; i++)
      for (let j = bj - 1; j <= bj + 1; j++)
        for (const s of this.map.get(TrackIndex.key(i, j)) ?? []) {
          const a = this.track[s]!;
          const b = this.track[s + 1]!;
          const dx = b.e - a.e;
          const dn = b.n - a.n;
          const t = Math.max(0, Math.min(1, ((e - a.e) * dx + (n - a.n) * dn) / (dx * dx + dn * dn || 1)));
          const d = Math.hypot(e - a.e - dx * t, n - a.n - dn * t);
          if (d < best) best = d;
        }
    return best;
  }
}

/** Surveyor's area in tile units: > 0 for exterior rings (MVT spec 4.3.4.4). */
function ringArea(ring: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++)
    a += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
  return a / 2;
}

/** Drops duplicate and nearly collinear vertices (open ring, LV95 metres). */
function simplifyRing(pts: En[], tol = 0.35): En[] {
  const out = pts.filter((p, i) => i === 0 || Math.hypot(p.e - pts[i - 1]!.e, p.n - pts[i - 1]!.n) > 0.2);
  if (out.length > 1 && Math.hypot(out[0]!.e - out.at(-1)!.e, out[0]!.n - out.at(-1)!.n) < 0.2) out.pop();
  for (let changed = true; changed && out.length > 3;) {
    changed = false;
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const a = out[(i + out.length - 1) % out.length]!;
      const b = out[i]!;
      const c = out[(i + 1) % out.length]!;
      const len = Math.hypot(c.e - a.e, c.n - a.n) || 1;
      const off = Math.abs((c.e - a.e) * (a.n - b.n) - (a.e - b.e) * (c.n - a.n)) / len;
      if (off < tol) {
        out.splice(i, 1);
        changed = true;
        i--;
      }
    }
  }
  return out;
}

function pointInRing(pts: En[], e: number, n: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.n > n !== b.n > n && e < ((b.e - a.e) * (n - a.n)) / (b.n - a.n) + a.e) inside = !inside;
  }
  return inside;
}

/** True if the footprint comes closer than `clear` to the track (edges sampled every 2 m). */
function footprintNearTrack(pts: En[], dist: (e: number, n: number) => number, clear: number): boolean {
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const len = Math.hypot(b.e - a.e, b.n - a.n);
    const k = Math.max(1, Math.ceil(len / 2));
    for (let s = 0; s < k; s++) {
      const t = s / k;
      if (dist(a.e + (b.e - a.e) * t, a.n + (b.n - a.n) * t) < clear) return true;
    }
  }
  return false;
}

export function settlementOf(rings: En[][]): Settlement {
  let minE = Infinity;
  let minN = Infinity;
  let maxE = -Infinity;
  let maxN = -Infinity;
  for (const r of rings)
    for (const p of r) {
      if (p.e < minE) minE = p.e;
      if (p.e > maxE) maxE = p.e;
      if (p.n < minN) minN = p.n;
      if (p.n > maxN) maxN = p.n;
    }
  return { rings, minE, minN, maxE, maxN };
}

function insideSettlement(s: Settlement, e: number, n: number): boolean {
  if (e < s.minE || e > s.maxE || n < s.minN || n > s.maxN) return false;
  let inside = false;
  for (const r of s.rings) if (pointInRing(r, e, n)) inside = !inside;
  return inside;
}

// ---------- one tile ----------

export interface TileFeatures {
  buildings: RawBuilding[];
  trees: En[];
  settlements: Settlement[];
  places: Place[];
  dropped: number;
}

/**
 * Features of one decompressed tile. Buildings, trees and places belong to the tile holding their centroid /
 * position (tiles overlap by a buffer); settlements are kept whole (overlaps don't matter for containment).
 */
export function tileFeatures(
  buf: Uint8Array,
  x: number,
  y: number,
  coarseDist: (e: number, n: number) => number,
  exactDist: (e: number, n: number) => number,
): TileFeatures {
  const layers = decodeTile(buf, ['building', 'landcover_pt', 'landuse', 'place']);
  const toLv95 = (px: number, py: number, extent: number) => {
    const w = tileToWgs84(VT_ZOOM, x + px / extent, y + py / extent);
    return wgs84ToLv95(w.lat, w.lon);
  };
  const out: TileFeatures = { buildings: [], trees: [], settlements: [], places: [], dropped: 0 };

  const bl = layers.building;
  for (const f of bl?.features ?? []) {
    if (f.type !== 3 || SKIP_BUILDING_CLASSES.has(String(f.props.class))) continue;
    const h = Number(f.props.render_height ?? 8);
    const minH = Number(f.props.render_min_height ?? 0);
    if (!(h - minH >= 2)) continue;
    for (const ring of f.geometry) {
      if (ring.length < 4 || ringArea(ring) <= 0) continue; // exterior rings only
      let cx = 0;
      let cy = 0;
      for (let i = 0; i < ring.length - 1; i++) {
        cx += ring[i]![0];
        cy += ring[i]![1];
      }
      cx /= ring.length - 1;
      cy /= ring.length - 1;
      if (cx < 0 || cy < 0 || cx >= bl!.extent || cy >= bl!.extent) continue;
      const pts = simplifyRing(ring.slice(0, -1).map(([px, py]) => toLv95(px, py, bl!.extent)));
      if (pts.length < 3) continue;
      const c = toLv95(cx, cy, bl!.extent);
      if (coarseDist(c.e, c.n) > BUILDING_RADIUS_M) continue;
      let area = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % pts.length]!;
        area += a.e * b.n - b.e * a.n;
      }
      if (Math.abs(area / 2) < 6) continue;
      if (
        (pointInRing(pts, c.e, c.n) && exactDist(c.e, c.n) < BUILDING_ROAD_CLEAR) ||
        footprintNearTrack(pts, exactDist, BUILDING_ROAD_CLEAR)
      ) {
        out.dropped++;
        continue;
      }
      const cls = f.props.class;
      const kind =
        cls === 'place_of_worship'
          ? BUILDING_KIND.worship
          : cls === 'tower'
            ? BUILDING_KIND.tower
            : cls === 'skyscraper'
              ? BUILDING_KIND.highRise
              : cls === 'greenhouse'
                ? BUILDING_KIND.greenhouse
                : BUILDING_KIND.generic;
      out.buildings.push({ pts, h, minH, kind });
    }
  }

  const tl = layers.landcover_pt;
  for (const f of tl?.features ?? []) {
    if (f.type !== 1 || f.props.class !== 'tree') continue;
    for (const part of f.geometry) {
      const [px, py] = part[0]!;
      if (px < 0 || py < 0 || px >= tl!.extent || py >= tl!.extent) continue;
      const p = toLv95(px, py, tl!.extent);
      if (coarseDist(p.e, p.n) > TREE_RADIUS_M || exactDist(p.e, p.n) < TREE_ROAD_CLEAR) continue;
      out.trees.push(p);
    }
  }

  const lu = layers.landuse;
  for (const f of lu?.features ?? []) {
    if (f.type !== 3 || !SETTLEMENT_CLASSES.has(String(f.props.class))) continue;
    const rings = f.geometry
      .filter((r) => r.length >= 4)
      .map((r) => r.slice(0, -1).map(([px, py]) => toLv95(px, py, lu!.extent)));
    if (rings.length) out.settlements.push(settlementOf(rings));
  }

  const pl = layers.place;
  for (const f of pl?.features ?? []) {
    const cls = String(f.props.class ?? '');
    const name = f.props.name;
    if (f.type !== 1 || !(cls in PLACE_CLASSES) || typeof name !== 'string' || !name) continue;
    const [px, py] = f.geometry[0]?.[0] ?? [-1, -1];
    if (px < 0 || py < 0 || px >= pl!.extent || py >= pl!.extent) continue;
    out.places.push({ name, cls, ...toLv95(px, py, pl!.extent) });
  }
  return out;
}

// ---------- town signs ----------

interface Part {
  name: string | null;
  i0: number;
  i1: number;
}

/**
 * Where the track enters and leaves built-up areas, with the locality's name. Signs for the start / end of the
 * route are left out when it starts / ends in town. At a seam between two localities the rider passes the leave
 * sign of the first and the enter sign of the second.
 */
export function townSigns(track: En[], settlements: Settlement[], places: Place[]): TownSign[] {
  if (track.length < 2) return [];
  const d = new Float64Array(track.length);
  for (let i = 1; i < track.length; i++)
    d[i] = d[i - 1]! + Math.hypot(track[i]!.e - track[i - 1]!.e, track[i]!.n - track[i - 1]!.n);
  const total = d[track.length - 1]!;

  // 1. built-up stretches
  const runs: { i0: number; i1: number }[] = [];
  for (let i = 0; i < track.length; i++) {
    const p = track[i]!;
    if (!settlements.some((s) => insideSettlement(s, p.e, p.n))) continue;
    const last = runs.at(-1);
    if (last && d[i]! - d[last.i1]! <= TOWN_GAP_M) last.i1 = i;
    else runs.push({ i0: i, i1: i });
  }
  const long = runs.filter((r) => d[r.i1]! - d[r.i0]! >= TOWN_MIN_M);

  // 2. name each point after the nearest locality, then clean up the parts
  const nameAt = (p: En): string | null => {
    let best: string | null = null;
    let bd = PLACE_RADIUS_M;
    for (const q of places) {
      const w = PLACE_CLASSES[q.cls] ?? Infinity;
      const dd = Math.hypot(q.e - p.e, q.n - p.n) * w;
      if (dd < bd) {
        bd = dd;
        best = q.name;
      }
    }
    return best;
  };
  const len = (p: Part) => d[p.i1]! - d[p.i0]!;
  const named: Part[][] = [];
  for (const r of long) {
    let parts: Part[] = [];
    for (let i = r.i0; i <= r.i1; i++) {
      const name = nameAt(track[i]!);
      const last = parts.at(-1);
      if (last && last.name === name) last.i1 = i;
      else parts.push({ name, i0: i, i1: i });
    }
    // Unnamed or short parts join a neighbour (the previous one, or the next for the first part).
    for (let changed = true; changed && parts.length > 1;) {
      changed = false;
      for (let k = 0; k < parts.length && parts.length > 1; k++) {
        const p = parts[k]!;
        if (p.name !== null && len(p) >= TOWN_PART_MIN_M) continue;
        const prev = parts[k - 1];
        const next = parts[k + 1];
        const into = prev && (prev.name !== null || !next) ? prev : next!;
        into.i0 = Math.min(into.i0, p.i0);
        into.i1 = Math.max(into.i1, p.i1);
        parts.splice(k, 1);
        changed = true;
        break;
      }
      // Neighbours with the same name are one part.
      parts = parts.reduce<Part[]>((acc, p) => {
        const last = acc.at(-1);
        if (last && last.name === p.name) last.i1 = p.i1;
        else acc.push(p);
        return acc;
      }, []);
    }
    if (parts.every((p) => p.name === null)) continue;
    named.push(parts.filter((p) => p.name !== null));
  }

  // 3. the same locality again shortly after: one stretch
  const joined: Part[][] = [];
  for (const parts of named) {
    const prev = joined.at(-1);
    const last = prev?.at(-1);
    if (prev && last && last.name === parts[0]!.name && d[parts[0]!.i0]! - d[last.i1]! < TOWN_REJOIN_M) {
      last.i1 = parts[0]!.i1;
      prev.push(...parts.slice(1));
    } else joined.push(parts);
  }

  // 4. signs
  const out: TownSign[] = [];
  const sign = (name: string, kind: TownSign['kind'], i: number) =>
    out.push({ name, kind, e: track[i]!.e, n: track[i]!.n, d: d[i]! });
  for (const parts of joined) {
    parts.forEach((p, k) => {
      if (k > 0) sign(parts[k - 1]!.name!, 'leave', p.i0);
      if (k > 0 || d[p.i0]! > TOWN_EDGE_M) sign(p.name!, 'enter', p.i0);
    });
    const last = parts.at(-1)!;
    if (total - d[last.i1]! > TOWN_EDGE_M) sign(last.name!, 'leave', last.i1);
  }
  return out;
}
