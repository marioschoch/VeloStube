/**
 * Grass, flowers and crops along the road, in 50 m pieces that exist only within sight of the camera. What grows
 * where follows the same field map the ground shader paints (fields.ts).
 */
import * as THREE from 'three';
import { CROP, parcelAt, type Crop } from './fields';
import type { PlantInstance, PlantKind } from './flora';
import { fbm, rng } from './rng';
import { PAVED, type Place } from './place';
import { COVER } from './terrain/data';
import { ROAD_HALF } from './terrain/sampler';

type Mix = [PlantKind, number][];

const VERGE: Mix = [['grass_mid', 38], ['grass_seed', 20], ['grass_short', 14], ['clover', 8], ['daisy', 7], ['buttercup', 4], ['poppy', 4], ['cornflower', 3], ['sage', 2]]; // prettier-ignore
const MEADOW: Mix = [['grass_mid', 46], ['grass_seed', 18], ['grass_short', 18], ['clover', 8], ['dandelion', 6], ['buttercup', 4]]; // prettier-ignore
const BLOOM: Mix[] = [
  [['grass_mid', 36], ['buttercup', 30], ['dandelion', 22], ['grass_seed', 12]],
  [['grass_mid', 36], ['daisy', 42], ['clover', 8], ['grass_seed', 14]],
  [['grass_mid', 38], ['sage', 34], ['daisy', 12], ['poppy', 4], ['grass_seed', 12]],
]; // prettier-ignore
const PASTURE: Mix = [
  ['grass_short', 66],
  ['clover', 14],
  ['dandelion', 9],
  ['grass_mid', 11],
];
const MOWN: Mix = [
  ['grass_short', 92],
  ['clover', 8],
];
const LAWN: Mix = [
  ['grass_short', 74],
  ['daisy', 14],
  ['clover', 12],
];
const FOREST: Mix = [
  ['fern', 44],
  ['grass_short', 30],
  ['grass_mid', 14],
  ['clover', 12],
];
const ALPINE: Mix = [['grass_short', 40], ['grass_dry', 22], ['gentian', 11], ['alpenrose', 9], ['buttercup', 9], ['edelweiss', 4], ['daisy', 5]]; // prettier-ignore
const JURA: Mix = [['grass_short', 44], ['grass_dry', 14], ['grass_mid', 16], ['gentian', 6], ['buttercup', 10], ['daisy', 6], ['clover', 4]]; // prettier-ignore

const CROPS: Partial<Record<Crop, PlantKind>> = {
  [CROP.wheat]: 'wheat',
  [CROP.barley]: 'barley',
  [CROP.maize]: 'maize',
  [CROP.rapeseed]: 'rapeseed',
};

function pick(mix: Mix, r: number): PlantKind {
  let sum = 0;
  for (const [, w] of mix) sum += w;
  let x = r * sum;
  for (const [k, w] of mix) if ((x -= w) < 0) return k;
  return mix[0]![0];
}

/** Ground slope (normal's y) and altitude decide what the shader paints as arable land. */
export function isArable(place: Place, e: number, n: number): boolean {
  const s = place.sampler;
  const h = s.height(e, n);
  if (h >= 850) return false;
  const gx = (s.height(e + 6, n) - s.height(e - 6, n)) / 12;
  const gn = (s.height(e, n + 6) - s.height(e, n - 6)) / 12;
  return 1 / Math.hypot(gx, 1, gn) > 0.985;
}

/** Plants along course distances d0…d1. `perTen` = plants per 10 m of road, `reach` = farthest from the road (m). */
export function* plantsJob(
  place: Place,
  d0: number,
  d1: number,
  perTen: number,
  reach: number,
): Generator<void, PlantInstance[], void> {
  const R = rng(place.seed ^ Math.imul(Math.round(d0) + 17, 2654435761));
  const out: PlantInstance[] = [];
  const count = Math.round(((d1 - d0) / 10) * perTen);
  for (let i = 0; i < count; i++) {
    if (i % 40 === 39) yield;
    const d = d0 + R() * (d1 - d0);
    const side = R() < 0.5 ? -1 : 1;
    const u = R();
    // half of everything grows in the strip next to the road, where the rider looks
    const beyond = u < 0.5 ? 0.42 + 4.2 * (u * 2) ** 1.3 : 4.6 + (reach - 4.6) * ((u - 0.5) * 2) ** 1.5;
    const r1 = R();
    const r2 = R();
    const r3 = R();
    if (!place.drawn(d)) continue;
    const p = place.at(d, side * (ROAD_HALF + beyond));
    if (beyond > 3 && place.roadDist(p.e, p.n) < ROAD_HALF + 0.5) continue;
    // nothing grows out of a pavement (this road's or one that passes close by), and only little right behind it
    if (beyond < 6 && place.paved(d) && (beyond < PAVED + 0.3 || r1 > 0.2)) continue;
    if (beyond > 3 && place.town(p.x, p.z) > 0.3 && place.roadDist(p.e, p.n) < ROAD_HALF + PAVED + 0.3)
      continue;
    const s = place.sampler;
    const cover = s.cover(p.e, p.n);
    if (cover === COVER.water) continue;
    const alt = p.y;
    const patch = fbm(p.x / 9, p.z / 9, place.seed + 5);
    let kind: PlantKind;
    let scale = 0.8 + r2 * 0.5;
    let warm = 0;
    if (
      s.cover(p.e + 7, p.n) === COVER.water ||
      s.cover(p.e, p.n + 7) === COVER.water ||
      s.cover(p.e - 7, p.n) === COVER.water ||
      s.cover(p.e, p.n - 7) === COVER.water
    ) {
      if (r1 > 0.75) continue;
      kind = beyond > 2.5 && patch > 0.42 ? 'reed' : 'grass_mid';
    } else if (cover === COVER.forest || cover === COVER.openForest) {
      if (r1 > (beyond < 2 ? 0.9 : 0.8)) continue;
      kind = beyond < 1.6 ? pick(VERGE, r3 * 0.75) : pick(FOREST, r3);
    } else if (cover === COVER.settlement) {
      if (r1 > 0.45 || (beyond > 5 && place.obstacles.blocked(p.e, p.n, 0.5))) continue;
      kind = pick(LAWN, r3);
      scale *= 0.8;
    } else if (cover === COVER.rock) {
      if (r1 > 0.25) continue;
      kind = pick(ALPINE, r3);
      warm = 0.5;
    } else {
      const parcel = parcelAt(p.x, p.z, isArable(place, p.e, p.n));
      const crop = CROPS[parcel.crop];
      const inField = place.roadDist(p.e, p.n) > 8.6 && parcel.edge > 1.4;
      if (inField && parcel.crop === CROP.soil) continue;
      if (inField && crop) {
        kind = crop;
        scale = 0.92 + r2 * 0.16;
      } else if (!inField) {
        // verge flowers come in drifts
        kind = alt > 1000 ? pick(alt > 1500 ? ALPINE : JURA, r3) : pick(VERGE, patch > 0.5 ? r3 : r3 * 0.8);
        if (beyond < 0.8) scale *= 0.7;
        warm = alt > 1000 ? 0.4 : 0;
      } else if (alt > 1000) {
        kind = pick(alt > 1500 ? ALPINE : JURA, r3);
        warm = 0.4;
      } else if (parcel.crop === CROP.mown) kind = pick(MOWN, r3);
      else if (parcel.crop === CROP.pasture) kind = pick(PASTURE, r3);
      else if (parcel.crop === CROP.flowers) {
        const rnd = ((parcel.id >>> 8) & 255) / 255;
        kind = pick(BLOOM[rnd < 0.4 ? 0 : rnd < 0.75 ? 1 : 2]!, patch > 0.42 ? r3 : r3 * 0.4);
      } else kind = pick(MEADOW, r3);
    }
    const v = 0.86 + R() * 0.28;
    out.push({
      kind,
      x: p.x,
      y: p.y - 0.02,
      z: p.z,
      scale,
      rot: R() * Math.PI * 2,
      tint: new THREE.Color(v * (1 + warm * 0.16), v, v * (1 - warm * 0.12)),
    });
  }
  return out;
}
