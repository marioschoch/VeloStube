/**
 * Field patchwork of open farmland. Every spot of the map belongs to a parcel with a crop; the ground shader (GLSL)
 * and the placement of crops, fences and animals (TypeScript) evaluate the same function, so they always agree.
 * Input: route coordinates (x east, z south, metres from the route start).
 */
export const CROP = {
  meadow: 0,
  mown: 1,
  flowers: 2,
  pasture: 3,
  wheat: 4,
  rapeseed: 5,
  maize: 6,
  barley: 7,
  soil: 8,
} as const;
export type Crop = (typeof CROP)[keyof typeof CROP];

/** Cumulative shares (of 256) of the crops on arable land; the first four also cover everything else. */
const SHARES: [Crop, number][] = [
  [CROP.meadow, 60],
  [CROP.mown, 92],
  [CROP.flowers, 122],
  [CROP.pasture, 154],
  [CROP.wheat, 188],
  [CROP.rapeseed, 206],
  [CROP.maize, 226],
  [CROP.barley, 242],
  [CROP.soil, 256],
];
/** From this share on a crop needs arable land. */
const ARABLE_FROM = 154;

const ROW = 85;
const ANGLE = 0.42;
const CA = Math.cos(ANGLE);
const SA = Math.sin(ANGLE);

export interface Parcel {
  crop: Crop;
  /** Distance to the parcel boundary (m). */
  edge: number;
  /** Coordinate across the working direction (m): rows of plants run along constant `across`. */
  across: number;
  id: number;
}

function hash(a: number, b: number): number {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export function parcelAt(x: number, z: number, arable: boolean): Parcel {
  const wx = x + 14 * Math.sin(z * 0.006 + 1.3) + 9 * Math.sin(z * 0.017);
  const wz = z + 16 * Math.sin(x * 0.0052) + 8 * Math.sin(x * 0.015 + 0.7);
  const u = CA * wx + SA * wz;
  const v = -SA * wx + CA * wz;
  const j = Math.floor(v / ROW);
  const hr = hash(j, 77);
  const width = 70 + (hr & 127);
  const uu = u + ((hr >>> 8) & 255);
  const i = Math.floor(uu / width);
  const id = hash(i, j);
  let share = id & 255;
  if (!arable && share >= ARABLE_FROM) share = Math.floor(((share - ARABLE_FROM) * ARABLE_FROM) / 102);
  const crop = SHARES.find(([, s]) => share < s)![0];
  const fu = uu - i * width;
  const fv = v - j * ROW;
  return { crop, edge: Math.min(fu, width - fu, fv, ROW - fv), across: fv, id };
}

/** Same function in GLSL: `Parcel parcelAt(vec2 xz, bool arable)`. */
export const FIELDS_GLSL = /* glsl */ `
  struct Parcel { int crop; float edge; float across; float rnd; };
  uint fieldHash(int a, int b) {
    uint h = uint(a) * 374761393u + uint(b) * 668265263u;
    h = (h ^ (h >> 13)) * 1274126177u;
    return h ^ (h >> 16);
  }
  Parcel parcelAt(highp vec2 p, bool arable) {
    highp float wx = p.x + 14.0 * sin(p.y * 0.006 + 1.3) + 9.0 * sin(p.y * 0.017);
    highp float wz = p.y + 16.0 * sin(p.x * 0.0052) + 8.0 * sin(p.x * 0.015 + 0.7);
    highp float u = ${CA.toFixed(7)} * wx + ${SA.toFixed(7)} * wz;
    highp float v = -${SA.toFixed(7)} * wx + ${CA.toFixed(7)} * wz;
    highp float j = floor(v / ${ROW.toFixed(1)});
    uint hr = fieldHash(int(j), 77);
    float width = 70.0 + float(hr & 127u);
    highp float uu = u + float((hr >> 8) & 255u);
    highp float i = floor(uu / width);
    uint id = fieldHash(int(i), int(j));
    int share = int(id & 255u);
    if (!arable && share >= ${ARABLE_FROM}) share = ((share - ${ARABLE_FROM}) * ${ARABLE_FROM}) / 102;
    Parcel r;
    ${SHARES.map(([c, s], k) => `${k ? 'else ' : ''}${k < SHARES.length - 1 ? `if (share < ${s}) ` : ''}r.crop = ${c};`).join('\n    ')}
    float fu = uu - i * width;
    float fv = v - j * ${ROW.toFixed(1)};
    r.edge = min(min(fu, width - fu), min(fv, ${ROW.toFixed(1)} - fv));
    r.across = fv;
    r.rnd = float((id >> 8) & 255u) / 255.0;
    return r;
  }
`;
