/**
 * What stands, grazes and strolls beside the road: guardrails, fences and lamps where they belong, then a handful of
 * small scenes per 100 m chosen from the surroundings (pasture → herd, mown field → bales, village → people …).
 * Deterministic per route, so everybody in a group sees the same.
 */
import * as THREE from 'three';
import type { ProcessedRoute } from '@/routes/model';
import type { AnimalGait, AnimalItem, AnimalKind } from './fauna';
import { CROP, parcelAt } from './fields';
import type { PropKind } from './propkit';
import type { Place, Spot } from './place';
import { isArable } from './plants';
import { CHUNK_M } from './quality';
import { rng } from './rng';
import { COVER } from './terrain/data';
import { ROAD_HALF } from './terrain/sampler';

export interface Furnishing {
  props: Map<PropKind, { matrices: THREE.Matrix4[]; tints: THREE.Color[] }>;
  animals: Map<AnimalKind, AnimalItem[]>;
}

const UP = new THREE.Vector3(0, 1, 0);
const WHITE = new THREE.Color(1, 1, 1);

class Scene {
  readonly out: Furnishing = { props: new Map(), animals: new Map() };
  private readonly taken: { x: number; z: number; r: number }[] = [];

  constructor(
    readonly place: Place,
    readonly R: () => number,
  ) {}

  /** Reserve a spot of radius r; false when something stands there already, it is in water, a wall or the road. */
  claim(x: number, z: number, r: number): boolean {
    const p = this.place;
    const e = x + p.originE;
    const n = p.originN - z;
    if (p.roadDist(e, n) < ROAD_HALF + 0.5 + r) return false;
    if (p.sampler.cover(e, n) === COVER.water) return false;
    if (p.obstacles.blocked(e, n, Math.min(8, r + 0.4))) return false;
    for (const t of this.taken) if (Math.hypot(t.x - x, t.z - z) < t.r + r) return false;
    this.taken.push({ x, z, r });
    return true;
  }

  matrix(x: number, y: number, z: number, heading: number, scale = 1): THREE.Matrix4 {
    return new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromAxisAngle(UP, heading),
      new THREE.Vector3(scale, scale, scale),
    );
  }

  push(kind: PropKind, m: THREE.Matrix4, tint = WHITE): void {
    let b = this.out.props.get(kind);
    if (!b) this.out.props.set(kind, (b = { matrices: [], tints: [] }));
    b.matrices.push(m);
    b.tints.push(tint);
  }

  prop(kind: PropKind, x: number, z: number, heading: number, scale = 1, sink = 0.03): void {
    this.push(kind, this.matrix(x, this.place.ground(x, z) - sink, z, heading, scale));
  }

  /** A straight section from a to b, sheared so that it follows the slope while its posts stay upright. */
  section(kind: PropKind, a: Spot, b: Spot, length: number, tint = WHITE): void {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const flat = Math.hypot(dx, dz) || 1;
    const f = flat / length;
    const m = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(dz / flat, 0, -dx / flat),
      UP,
      new THREE.Vector3((dx / flat) * f, (b.y - a.y) / length, (dz / flat) * f),
    );
    m.setPosition((a.x + b.x) / 2, (a.y + b.y) / 2 - 0.02, (a.z + b.z) / 2);
    this.push(kind, m, tint);
  }

  animal(
    kind: AnimalKind,
    gait: AnimalGait,
    x: number,
    z: number,
    heading: number,
    o: Partial<AnimalItem> & { scale?: number; y?: number } = {},
  ): void {
    const { R, place } = this;
    const y = o.y ?? place.ground(x, z) - 0.02;
    const item: AnimalItem = {
      matrix: this.matrix(x, y, z, heading, o.scale ?? 0.93 + R() * 0.14),
      gait,
      phase: R(),
    };
    if (o.tint) item.tint = o.tint;
    if (o.speed !== undefined) item.speed = o.speed;
    if (o.radius !== undefined) item.radius = o.radius;
    if (o.range !== undefined) {
      item.range = o.range;
      const h = o.range / 2;
      const sx = Math.sin(heading) * h;
      const sz = Math.cos(heading) * h;
      item.slope = o.slope ?? (place.ground(x + sx, z + sz) - place.ground(x - sx, z - sz)) / o.range;
    }
    const list = this.out.animals.get(kind);
    if (list) list.push(item);
    else this.out.animals.set(kind, [item]);
  }

  /** Scatter a herd around a centre, all inside the same parcel. */
  herd(
    c: Spot,
    n: number,
    spread: number,
    id: number | null,
    one: (x: number, z: number, i: number) => void,
  ): void {
    const { R, place } = this;
    let made = 0;
    for (let k = 0; k < n * 3 && made < n; k++) {
      const a = R() * Math.PI * 2;
      const r = Math.sqrt(R()) * spread;
      const x = c.x + Math.cos(a) * r;
      const z = c.z + Math.sin(a) * r;
      const e = x + place.originE;
      const north = place.originN - z;
      if (place.sampler.cover(e, north) !== COVER.open) continue;
      if (place.roadDist(e, north) < ROAD_HALF + 5) continue;
      if (id !== null) {
        const f = parcelAt(x, z, isArable(place, e, north));
        if (f.id !== id || f.edge < 2) continue;
      }
      if (!this.claim(x, z, 1.1)) continue;
      one(x, z, made++);
    }
  }
}

/** Jura walls are pale limestone. */
const LIMESTONE = new THREE.Color(1.75, 1.6, 1.35);

/** People's clothes. */
const CLOTHES = [0xffffff, 0xd8e4f0, 0xf0d8d0, 0xe0f0d8, 0xf4ecc8, 0xd6d0e8].map((c) => new THREE.Color(c));

/** Slots tried per side of the road and chunk. */
const SLOTS = 3;

export function* furnish(
  place: Place,
  route: ProcessedRoute,
  index: number,
  chunkEnd: number,
): Generator<void, Furnishing, void> {
  const d0 = index * CHUNK_M;
  const d1 = Math.min(chunkEnd, d0 + CHUNK_M);
  const R = rng(place.seed ^ Math.imul(index + 1, 0x9e3779b1));
  const s = new Scene(place, R);
  yield* furniture(s, d0, d1);
  for (const side of [-1, 1] as const)
    for (let k = 0; k < SLOTS; k++) {
      const d = d0 + ((k + 0.15 + R() * 0.7) / SLOTS) * (d1 - d0);
      const lateral = 11 + R() ** 1.4 * 26;
      const seed = R();
      if (place.drawn(d)) scene(s, d, side, lateral, seed);
      yield;
    }
  roadsidePeople(s, route, d0, d1);
  return s.out;
}

/** Things in rows along the road. */
function* furniture(s: Scene, d0: number, d1: number): Generator<void, void, void> {
  const { place, R } = s;
  const { sampler } = place;
  const town = (d: number) => {
    const p = place.at(d, 0);
    return place.town(p.x, p.z);
  };
  for (const side of [-1, 1] as const) {
    // guardrails where the ground drops away
    const rail = (ROAD_HALF + 0.85) * side;
    for (let d = d0; d + 4 <= d1 + 0.01; d += 4) {
      if (!place.drawn(d + 2)) continue;
      const road = place.at(d + 2, 0);
      const out = place.at(d + 2, side * (ROAD_HALF + 11));
      const far = place.at(d + 2, side * (ROAD_HALF + 20));
      const bend = place.path.curvature(d + 2, 12) * side;
      const steep = road.y - out.y > (bend < -0.008 ? 1.8 : 3) && road.y - far.y > 3.5;
      if (
        !steep ||
        sampler.cover(far.e, far.n) === COVER.water ||
        place.roadDist(out.e, out.n) < ROAD_HALF + 6
      )
        continue;
      if (town(d + 2) > 0.5) continue;
      s.section('guardrail', place.at(d, rail), place.at(d + 4, rail), 4);
    }
    yield;
    // fences and dry stone walls around pastures
    const off = (ROAD_HALF + 3.1) * side;
    let last = -10;
    for (let d = d0; d + 3 <= d1 + 0.01; d += 3) {
      if (!place.drawn(d + 1.5)) continue;
      const q = place.at(d + 1.5, side * (ROAD_HALF + 9));
      if (sampler.cover(q.e, q.n) !== COVER.open || town(d) > 0.4) continue;
      const f = parcelAt(q.x, q.z, isArable(place, q.e, q.n));
      const alp = q.y > 1000;
      if (f.crop !== CROP.pasture && !(alp && (f.id & 7) < 5)) continue;
      const a = place.at(d, off);
      const b = place.at(d + 3, off);
      if (place.roadDist(b.e, b.n) < ROAD_HALF + 2 || Math.abs(b.y - a.y) > 1.6) continue;
      if (place.obstacles.blocked(a.e, a.n, 1)) continue;
      const style = (f.id >>> 4) & 7;
      if (q.y > 800 && q.y < 1700 && style < 3) s.section('stone_wall', a, b, 3, LIMESTONE);
      else if (style < 6) s.section('wooden_fence', a, b, 3);
      else if (d - last >= 5.9) {
        last = d;
        s.push('fence_post', s.matrix(a.x, a.y, a.z, 0));
      }
    }
    yield;
    // delineators outside towns, closer together in bends
    for (let d = Math.ceil(d0 / 25) * 25; d < d1; d += 25) {
      if (!place.drawn(d)) continue;
      const tight = Math.abs(place.path.curvature(d, 15)) > 1 / 120;
      if ((d % 50 !== 0 && !tight) || town(d) > 0.4) continue;
      const p = place.at(d, side * (ROAD_HALF + 0.6));
      s.push('delineator', s.matrix(p.x, p.y, p.z, Math.atan2(p.tx, p.tz) + (side > 0 ? Math.PI : 0)));
    }
    // street lamps and parked cars
    for (let d = Math.ceil(d0 / 34) * 34; d < d1; d += 34) {
      if (!place.drawn(d) || town(d) < 0.6) continue;
      if (Math.round(d / 34) % 2 === (side > 0 ? 0 : 1)) {
        const p = place.at(d, side * (ROAD_HALF + 1.62));
        if (!place.obstacles.blocked(p.e, p.n, 0.3))
          s.push('street_lamp', s.matrix(p.x, p.y + 0.1, p.z, Math.atan2(-p.rx * side, -p.rz * side)));
      }
      if (R() < 0.4) {
        const p = place.at(d + 9, side * (ROAD_HALF + 3.6));
        if (place.town(p.x, p.z) > 0.6 && s.claim(p.x, p.z, 2.2))
          s.prop(
            R() < 0.55 ? 'car_parked_a' : 'car_parked_b',
            p.x,
            p.z,
            Math.atan2(p.tx, p.tz) + (R() < 0.5 ? Math.PI : 0),
          );
      }
    }
    yield;
  }
}

/** One small scene chosen by what surrounds the spot. */
function scene(s: Scene, d: number, side: number, lateral: number, roll: number): void {
  const { place, R } = s;
  const c = place.at(d, side * lateral);
  const cover = place.sampler.cover(c.e, c.n);
  const alt = c.y;
  const face = R() * Math.PI * 2;
  const near = (k: number) => place.at(d, side * (ROAD_HALF + k));
  const forestBehind = place.sampler.cover(c.e + c.rx * side * 35, c.n - c.rz * side * 35) === COVER.forest;

  if (cover === COVER.settlement) {
    const p = near(2.6 + R() * 1.6);
    const toRoad = Math.atan2(-c.rx * side, -c.rz * side);
    if (roll < 0.09) {
      const q = near(4);
      if (s.claim(q.x, q.z, 1.6)) s.prop('fountain', q.x, q.z, toRoad);
    } else if (roll < 0.17) {
      if (s.claim(p.x, p.z, 1)) s.prop('bench', p.x, p.z, toRoad);
    } else if (roll < 0.22) {
      const q = near(4.5);
      if (s.claim(q.x, q.z, 1)) s.prop('flag_pole', q.x, q.z, face);
    } else if (roll < 0.27) {
      const q = near(3.2);
      if (s.claim(q.x, q.z, 1.8)) {
        s.prop('bus_stop', q.x, q.z, toRoad);
        for (let i = 0; i < 2; i++)
          s.animal(
            R() < 0.5 ? 'spectator_a' : 'hiker_a',
            'stand',
            q.x + c.tx * (1.6 + i),
            q.z + c.tz * (1.6 + i),
            toRoad,
            { tint: CLOTHES[(R() * 6) | 0]! },
          );
      }
    } else if (roll < 0.5) {
      // somebody out for a walk on the pavement, some with a dog
      const q = place.at(d, side * (ROAD_HALF + 1.2));
      const along = Math.atan2(q.tx, q.tz);
      const range = 14;
      const straight = Math.abs(place.path.curvature(d, 12)) < 1 / 200;
      const o = { range: straight ? range : 0, slope: 0, y: q.y + 0.12, tint: CLOTHES[(R() * 6) | 0]! };
      const slope = (place.at(d + 5, 0).y - place.at(d - 5, 0).y) / 10;
      o.slope = slope;
      s.animal(R() < 0.5 ? 'hiker_b' : 'spectator_b', straight ? 'walk' : 'stand', q.x, q.z, along, o);
      if (roll < 0.33) {
        const w = place.at(d + 1.3, side * (ROAD_HALF + 1.5));
        s.animal('dog', straight ? 'walk' : 'stand', w.x, w.z, along, {
          range: straight ? range : 0,
          slope,
          y: w.y + 0.12,
          speed: 1.2,
        });
      }
    } else if (roll < 0.58) {
      if (s.claim(p.x, p.z, 0.5)) s.animal('cat', 'stand', p.x, p.z, face);
    } else if (roll < 0.66)
      s.herd(c, 5, 5, null, (x, z) =>
        s.animal('chicken', R() < 0.5 ? 'graze' : 'walk', x, z, R() * 6.3, { range: 3 }),
      );
    return;
  }

  if (cover === COVER.forest || cover === COVER.openForest) {
    const q = near(2.7 + R());
    if (roll < 0.16) {
      if (s.claim(q.x, q.z, 1.6)) s.prop('wood_pile', q.x, q.z, Math.atan2(q.tx, q.tz));
    } else if (roll < 0.3) {
      if (s.claim(q.x, q.z, 1))
        s.prop(R() < 0.5 ? 'rock_a' : 'rock_b', q.x, q.z, face, 0.6 + R() * 0.7, 0.15);
    } else if (roll < 0.36) {
      const w = near(9);
      if (s.claim(w.x, w.z, 1)) s.animal('deer', 'stand', w.x, w.z, face);
    } else if (roll < 0.39) {
      const w = near(5);
      if (s.claim(w.x, w.z, 1)) s.animal('fox', 'walk', w.x, w.z, face, { range: 12 });
    } else if (roll < 0.44) if (s.claim(q.x, q.z, 0.8)) s.prop('hiking_sign', q.x, q.z, face);
    return;
  }

  if (cover === COVER.rock || alt > 1750) {
    if (roll < 0.65)
      for (let i = 0; i < 4; i++) {
        const x = c.x + (R() - 0.5) * 22;
        const z = c.z + (R() - 0.5) * 22;
        const k = 0.5 + R() * 1.5;
        if (s.claim(x, z, k))
          s.prop((['rock_a', 'rock_b', 'rock_c'] as const)[(R() * 3) | 0]!, x, z, R() * 6.3, k, 0.2);
      }
    else if (roll < 0.8)
      s.herd(c, 5, 9, null, (x, z) => s.animal('goat', R() < 0.7 ? 'graze' : 'stand', x, z, R() * 6.3));
    else s.herd(near(8), 3, 5, null, (x, z) => s.animal('marmot', 'stand', x, z, R() * 6.3));
    return;
  }
  if (cover !== COVER.open) return;

  const f = parcelAt(c.x, c.z, isArable(place, c.e, c.n));
  const tag = (f.id >>> 16) & 255;
  const pasture = f.crop === CROP.pasture || (alt > 1000 && (f.id & 7) < 5);
  if (pasture) {
    if (roll > 0.82) return;
    // everybody in a parcel belongs to the same herd and faces roughly the same way (into the wind)
    const drift = (tag / 255) * Math.PI * 2;
    if (alt < 1000 && tag < 50)
      s.herd(c, 9, 15, f.id, (x, z) =>
        s.animal('sheep', R() < 0.75 ? 'graze' : 'stand', x, z, drift + (R() - 0.5) * 3),
      );
    else if (alt < 1000 && tag < 85)
      s.herd(c, 3, 16, f.id, (x, z) =>
        s.animal('horse', R() < 0.7 ? 'graze' : 'stand', x, z, drift + (R() - 0.5) * 3),
      );
    else {
      const breed: AnimalKind = tag < 165 ? 'cow_brown' : 'cow_spotted';
      s.herd(c, 7, 17, f.id, (x, z, i) => {
        const calf = i === 5 && tag % 3 === 0;
        const g = R();
        const heading = drift + (R() - 0.5) * 2.6;
        s.animal(calf ? 'calf' : breed, g < 0.68 ? 'graze' : g < 0.93 ? 'stand' : 'walk', x, z, heading, {
          range: 9,
        });
      });
    }
    return;
  }
  switch (f.crop) {
    case CROP.mown: {
      if (roll > 0.72) break;
      const kind: PropKind = tag < 128 ? 'hay_bale_round' : 'hay_bale_wrapped';
      const row = 0.42 + (tag & 1 ? Math.PI / 2 : 0);
      s.herd(c, 5, 22, f.id, (x, z) => {
        // nobody leaves round bales on a slope
        const y = place.ground(x, z);
        const fall = Math.abs(place.ground(x + 3, z) - y) + Math.abs(place.ground(x, z + 3) - y);
        if (fall < 0.5) s.prop(kind, x, z, row + (R() - 0.5) * 0.3, 1, 0.04 + fall * 0.2);
      });
      if (tag % 5 === 0) {
        const w = near(9);
        if (s.claim(w.x, w.z, 0.6)) s.animal('farmer', 'stand', w.x, w.z, face);
      }
      break;
    }
    case CROP.soil:
      if (roll < 0.5)
        s.herd(c, 6, 9, f.id, (x, z) =>
          s.animal('crow', R() < 0.6 ? 'graze' : 'walk', x, z, R() * 6.3, { range: 2 }),
        );
      break;
    default: {
      if (f.crop > CROP.pasture) break;
      if (roll < 0.12 && forestBehind)
        s.herd(c, 3, 8, f.id, (x, z) =>
          s.animal('deer', R() < 0.6 ? 'graze' : 'stand', x, z, face + (R() - 0.5)),
        );
      else if (roll < 0.17 && alt < 700)
        s.herd(c, 2, 6, f.id, (x, z) => s.animal('stork', 'walk', x, z, R() * 6.3, { range: 5 }));
      else if (roll < 0.24) {
        const q = near(3.4);
        // a bench looks into the valley
        const down = place.at(d, 40).y < place.at(d, -40).y ? 1 : -1;
        if (s.claim(q.x, q.z, 1)) s.prop('bench', q.x, q.z, Math.atan2(c.rx * down, c.rz * down));
      } else if (roll < 0.28) {
        const q = near(3.2);
        if (s.claim(q.x, q.z, 0.8)) s.prop('wayside_cross', q.x, q.z, Math.atan2(-c.rx * side, -c.rz * side));
      } else if (roll < 0.35) {
        const q = near(2.3);
        if (s.claim(q.x, q.z, 0.4)) s.prop('hiking_sign', q.x, q.z, face);
      }
      if (roll > 0.45 && f.crop === CROP.flowers)
        for (let i = 0; i < 6; i++) {
          const q = place.at(d + (R() - 0.5) * 14, side * (ROAD_HALF + 1.5 + R() * 6));
          s.animal('butterfly', 'fly', q.x, q.z, R() * 6.3, {
            y: q.y + 0.6 + R() * 0.5,
            radius: 0.7 + R() * 1.4,
            scale: 1.25,
          });
        }
    }
  }
}

/** Hikers on the verge, and spectators who cheer at the start and near the top of every climb. */
function roadsidePeople(s: Scene, route: ProcessedRoute, d0: number, d1: number): void {
  const { place, R } = s;
  const hike = R();
  const hd = d0 + R() * (d1 - d0);
  if (hike < 0.13 && place.drawn(hd) && Math.abs(place.path.curvature(hd, 15)) < 1 / 260) {
    const side = R() < 0.5 ? -1 : 1;
    const p = place.at(hd, side * (ROAD_HALF + 1.25));
    if (place.town(p.x, p.z) < 0.3) {
      const heading = Math.atan2(p.tx, p.tz) + (R() < 0.5 ? Math.PI : 0);
      const back = Math.cos(heading) * p.tz + Math.sin(heading) * p.tx > 0 ? 1 : -1;
      const slope = ((place.at(hd + 6, 0).y - place.at(hd - 6, 0).y) / 12) * back;
      for (let i = 0; i < 2; i++) {
        const q = place.at(hd + i * 1.5, side * (ROAD_HALF + 1.15 + i * 0.35));
        s.animal(i ? 'hiker_b' : 'hiker_a', 'walk', q.x, q.z, heading, {
          range: 22,
          slope,
          y: q.y,
          tint: CLOTHES[(R() * 6) | 0]!,
        });
      }
    }
  }
  const crowd = (from: number, to: number, n: number) => {
    const a = Math.max(d0, from);
    const b = Math.min(d1, to);
    if (b <= a) return;
    const count = Math.round((n * (b - a)) / (to - from));
    for (let i = 0; i < count; i++) {
      const side = R() < 0.5 ? -1 : 1;
      const d = a + R() * (b - a);
      if (!place.drawn(d)) continue;
      const p = place.at(d, side * (ROAD_HALF + 0.95 + R() * 1.1));
      if (place.obstacles.blocked(p.e, p.n, 0.3) || place.roadDist(p.e, p.n) < ROAD_HALF + 0.6) continue;
      const lift = place.town(p.x, p.z) > 0.6 ? 0.12 : 0;
      s.animal(
        R() < 0.5 ? 'spectator_a' : 'spectator_b',
        R() < 0.8 ? 'cheer' : 'stand',
        p.x,
        p.z,
        Math.atan2(-p.rx * side, -p.rz * side) + (R() - 0.5) * 0.8,
        {
          y: p.y + lift,
          tint: CLOTHES[(R() * 6) | 0]!,
        },
      );
    }
  };
  crowd(6, 60, 14);
  if (route.meta.distanceM > 1500 && !route.meta.loop)
    crowd(route.meta.distanceM - 60, route.meta.distanceM, 12);
  for (const c of route.climbs)
    if (c.gainM > 60) crowd(c.endD - 90, c.endD + 10, Math.min(26, 8 + c.gainM / 25));
}
