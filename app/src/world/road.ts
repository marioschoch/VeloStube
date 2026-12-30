/**
 * Road: 100 m pieces with a shaped cross-section (asphalt, gravel shoulder, grass verge; kerbs and pavements in
 * towns). Lane markings, wheel tracks, cracks, patches, puddles and the ragged edge are drawn by the shader from
 * the position on the road (`uvRoad` = metres across, metres along), so they are sharp at any distance.
 */
import * as THREE from 'three';
import { SKY_GLSL, worldMaterial } from './atmosphere';
import { FIELDS_GLSL } from './fields';
import type { CoursePath } from './path';
import { drawnAt, reversalBetween, type CourseLayout } from './retrace';
import { GROUND_GLSL } from './terrain/ground';
import { ROAD_HALF } from './terrain/sampler';
import { textureUniforms } from './textures';

/** Across-road profile: offset from the centreline and height relative to the road (m). */
const PROFILE: [number, number][] = [
  [0, 0.02],
  [ROAD_HALF, 0],
  [ROAD_HALF + 0.7, -0.05],
  [ROAD_HALF + 2.4, -0.19],
];
const KERB_IN = ROAD_HALF + 0.05;
const PAVEMENT_OUT = ROAD_HALF + 1.75;
const KERB_H = 0.12;

let shared: THREE.MeshLambertMaterial | null = null;

export function roadMaterial(): THREE.MeshLambertMaterial {
  shared ??= worldMaterial(
    new THREE.MeshLambertMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    'road',
    (s) => {
      s.vertexShader = s.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec3 road; // across (m), along (m), town 0..1
          varying vec3 vRoad;
          varying vec3 vP;`,
        )
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvRoad = road; vP = position;`)
        .replace(
          '#include <project_vertex>',
          // The far landscape is a coarser model: a depth bias growing with distance keeps the road above it.
          `#include <project_vertex>\ngl_Position.z -= 2.4e-6 * gl_Position.w;`,
        );
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vRoad;
          varying vec3 vP;
          uniform sampler2D tRoad;
          uniform vec3 uSunColor;
          float gloss = 0.0;
          float puddle = 0.0;
          ${FIELDS_GLSL}
          ${GROUND_GLSL}
          ${SKY_GLSL}
          float bandAA(float x, float c, float w, float aa) {
            return smoothstep(w + aa, w - aa, abs(x - c));
          }`,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          float u = vRoad.x, along = vRoad.y, au = abs(u);
          float town = smoothstep(0.35, 0.65, vRoad.z);
          float aaU = clamp(fwidth(u), 0.004, 0.4) * 0.75, aaV = fwidth(along) * 0.75;
          vec3 fine = texture2D(tRoad, vec2(u, along) * 0.37).rgb;
          vec3 wide = texture2D(tRoad, vec2(u * 0.09 + 0.31, along * 0.061)).rgb;
          vec4 nz = texture2D(tNoise, vP.xz * 0.023);

          // asphalt: sections of different age, polished wheel tracks, dark oil strip, tar seams, repairs
          float age = texture2D(tNoise, vec2(0.37, along * 0.0007)).r;
          vec3 c = mix(vec3(0.068, 0.067, 0.067), vec3(0.158, 0.153, 0.145), 0.25 + 0.6 * age);
          c *= 1.0 + (fine.r - 0.5) * 1.25 + (wide.b - 0.5) * 0.42;
          float lane = abs(au - ROAD_HALF_W * 0.5);
          c *= 1.0 + 0.10 * smoothstep(0.42, 0.18, abs(lane - 0.62)) - 0.07 * smoothstep(0.35, 0.0, lane);
          // hairline cracks: only in old sections, only where the noise says so
          float seam = smoothstep(0.35, 0.8, texture2D(tRoad, vec2(u * 0.075, along * 0.063)).g) * smoothstep(0.5, 0.75, age) * smoothstep(0.5, 0.65, nz.r) * 0.45;
          seam = max(seam, bandAA(u, 0.07, 0.018, aaU) * 0.7);
          c = mix(c, vec3(0.022), seam * 0.85);
          float cell = floor(along / 23.0);
          float rn = fract(sin(cell * 12.9898) * 43758.5453);
          if (rn > 0.84) {
            vec2 q = vec2(u - mix(-1.6, 1.6, fract(rn * 17.0)), fract(along / 23.0) * 23.0 - 11.0);
            float patchD = max(abs(q.x) - 0.75, abs(q.y) - (1.2 + 3.0 * fract(rn * 31.0)));
            c = mix(c, vec3(0.066, 0.065, 0.066) * (1.0 + (fine.r - 0.5) * 1.1), smoothstep(aaU, -aaU, patchD));
            c = mix(c, vec3(0.020), smoothstep(0.045 + aaU, 0.0, abs(patchD)) * 0.8);
          }

          // paint
          float worn = 0.80 + 0.20 * smoothstep(0.25, 0.55, fine.r + nz.r * 0.4 - 0.1);
          vec3 white = vec3(0.62, 0.62, 0.60);
          float period = town > 0.5 ? 6.0 : 9.0;
          float on = town > 0.5 ? 2.0 : 3.0;
          float dash = abs(mod(along, period) - period * 0.5);
          float mid = bandAA(u, 0.0, 0.065, aaU) * smoothstep(on * 0.5 + aaV, on * 0.5 - aaV, dash);
          float side = bandAA(au, ROAD_HALF_W - 0.26, 0.055, aaU) * (1.0 - town);
          c = mix(c, white, max(mid, side) * worn);
          // yellow dashed cycle lanes and zebra crossings, as in every Swiss town
          vec3 yellow = vec3(0.66, 0.42, 0.030);
          float cyc = bandAA(au, ROAD_HALF_W - 1.3, 0.05, aaU) * smoothstep(0.5 + aaV, 0.5 - aaV, abs(mod(along, 2.0) - 1.0));
          float zc = mod(along + 40.0, 170.0) - 85.0;
          float zebra = smoothstep(1.7 + aaV, 1.7 - aaV, abs(zc)) * smoothstep(0.26 + aaU, 0.26 - aaU, abs(mod(u + 0.5, 1.0) - 0.5)) * step(au, ROAD_HALF_W - 0.25);
          cyc *= step(3.0, abs(zc));
          c = mix(c, yellow, max(cyc, zebra) * worn * town);

          // edge crumbles into gravel, gravel into grass
          float rough = (nz.g - 0.5) * 0.35 + (texture2D(tNoise, vP.xz * 0.21).r - 0.5) * 0.30;
          float grit = texture2D(tGround, vP.xz * 0.55).a;
          vec3 gravel = vec3(0.225, 0.205, 0.170) * (1.0 + (grit - 0.5) * 1.5);
          float isGravel = smoothstep(ROAD_HALF_W - 0.02 - aaU, ROAD_HALF_W + 0.02 + aaU, au + rough * 0.22);
          c = mix(c, gravel, isGravel * (1.0 - town));
          float isGrass = smoothstep(ROAD_HALF_W + 0.22 - aaU, ROAD_HALF_W + 0.5 + aaU, au + rough * 1.1) * (1.0 - town);
          if (isGrass > 0.0) c = mix(c, groundAlbedo(vP.xz, vec4(0.0), vec3(0.0, 1.0, 0.0), 1.0, vP.y), isGrass);
          // pavement with granite kerb
          float walk = smoothstep(ROAD_HALF_W - aaU, ROAD_HALF_W + aaU, au) * town;
          vec3 slab = vec3(0.245, 0.240, 0.232) * (1.0 + (fine.r - 0.5) * 0.8 + (nz.r - 0.5) * 0.2);
          slab *= 1.0 - 0.35 * bandAA(mod(along, 2.0), 1.0, 0.012, aaV);
          vec3 kerb = vec3(0.36, 0.355, 0.345) * (1.0 + (grit - 0.5) * 0.5) * (1.0 - 0.5 * bandAA(mod(along, 1.0), 0.5, 0.01, aaV));
          c = mix(c, mix(kerb, slab, smoothstep(ROAD_HALF_W + 0.22, ROAD_HALF_W + 0.24, au)), walk);

          // rain: darker, glossy, water standing in the hollows
          float hard = 1.0 - isGrass;
          puddle = uWet * hard * smoothstep(0.62, 0.72, nz.r * 0.6 + wide.b * 0.55) * (1.0 - walk) * (1.0 - isGravel * (1.0 - town));
          c *= mix(1.0, 0.52, uWet * hard);
          gloss = uWet * hard * mix(0.35, 1.0, puddle);
          // snow: cleared wheel tracks, slush between them
          float track = smoothstep(0.55, 0.2, abs(lane - 0.62)) * step(au, ROAD_HALF_W);
          float snow = uSnow * mix(0.92, 0.12, track) * smoothstep(0.1, 0.5, nz.g + 0.35 + uSnow * 0.2);
          c = mix(c, vec3(0.74, 0.77, 0.82), clamp(snow * hard + 0.0, 0.0, 1.0) * (1.0 - isGrass));
          diffuseColor.rgb = c;`.replaceAll('ROAD_HALF_W', ROAD_HALF.toFixed(2)),
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
          if (gloss > 0.01) {
            vec3 view = normalize(vFogRay);
            vec2 r = (texture2D(tRoad, vRoad.xy * 0.5).rg - 0.5) * mix(0.22, 0.015, puddle);
            vec3 N = normalize(vec3(r.x, 1.0, r.y));
            float F = 0.03 + 0.97 * pow(1.0 - max(dot(N, -view), 0.0), 5.0);
            vec3 R = reflect(view, N);
            R.y = abs(R.y) + 0.03;
            vec3 H = normalize(uSunDir - view);
            outgoingLight += (skyRadiance(normalize(R)) * F + uSunColor * pow(max(dot(N, H), 0.0), 120.0) * 0.6) * gloss;
          }
          #include <opaque_fragment>`,
        );
    },
    textureUniforms,
  );
  return shared;
}

interface Row {
  d: number;
  x: number;
  y: number;
  z: number;
  /** Unit vector to the right. */
  rx: number;
  rz: number;
}

export interface RoadContext {
  path: CoursePath;
  layout: CourseLayout;
  /** 0 countryside … 1 town at a route position (x, z). */
  town(x: number, z: number): number;
}

class Sink {
  readonly pos: number[] = [];
  readonly road: number[] = [];
  readonly idx: number[] = [];

  /** Ribbon through the rows for a list of (offset, height) points from left to right. */
  strip(rows: Row[], profile: readonly [number, number][], town: number[], tag?: number): void {
    const base = this.pos.length / 3;
    const P = profile.length;
    rows.forEach((r, i) => {
      for (const [o, h] of profile) {
        this.pos.push(r.x + r.rx * o, r.y + h, r.z + r.rz * o);
        this.road.push(tag === undefined ? o : Math.sign(o) * Math.max(Math.abs(o), tag), r.d, town[i]!);
      }
    });
    for (let i = 0; i < rows.length - 1; i++)
      for (let j = 0; j < P - 1; j++) {
        const a = base + i * P + j;
        this.idx.push(a, a + 1, a + P, a + 1, a + P + 1, a + P);
      }
  }

  geometry(): THREE.BufferGeometry | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('road', new THREE.Float32BufferAttribute(this.road, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

const mirrored = (p: [number, number][]): [number, number][] => [
  ...p
    .slice(1)
    .reverse()
    .map(([o, h]): [number, number] => [-o, h]),
  ...p,
];
const FULL = mirrored(PROFILE);
const WALK_R: [number, number][] = [
  [KERB_IN, 0],
  [KERB_IN + 0.01, KERB_H],
  [PAVEMENT_OUT, KERB_H + 0.02],
  [PAVEMENT_OUT + 0.02, -0.25],
];
const WALK_L = mirrored(WALK_R).slice(0, WALK_R.length);

/** Road surface of course distances d0…d1 (route coordinates), or null where an earlier pass already built it. */
export function buildRoad(ctx: RoadContext, d0: number, d1: number): THREE.BufferGeometry | null {
  const { path, layout } = ctx;
  const sink = new Sink();
  const step = 2.5;
  const n = Math.max(1, Math.round((d1 - d0) / step));
  let rows: Row[] = [];
  const flush = () => {
    if (rows.length > 1) {
      const town = rows.map((r) => ctx.town(r.x, r.z));
      sink.strip(rows, FULL, town);
      // pavements only where the whole piece is in town: their ends would hang in the air otherwise
      let run: Row[] = [];
      const put = () => {
        if (run.length > 3)
          for (const p of [WALK_L, WALK_R])
            sink.strip(run, p, new Array(run.length).fill(1), ROAD_HALF + 0.05);
        run = [];
      };
      rows.forEach((r, i) => {
        if (town[i]! > 0.6) run.push(r);
        else put();
      });
      put();
    }
    rows = [];
  };
  for (let i = 0; i <= n; i++) {
    const d = d0 + ((d1 - d0) * i) / n;
    if (i > 0 && !drawnAt(layout, d - (d1 - d0) / n / 2)) flush();
    const p = path.pose(d);
    rows.push({ d, x: p.x, y: p.y, z: p.z, rx: -p.tz, rz: p.tx });
    if (i > 0 && !drawnAt(layout, d - (d1 - d0) / n / 2)) rows = rows.slice(-1);
  }
  flush();
  const r = reversalBetween(layout, d0 - 1e-3, d1);
  if (r !== null && drawnAt(layout, r - layout.step / 2)) turningCircle(sink, path, r);
  return sink.geometry();
}

/**
 * The road seen from afar: a plain ribbon of 5 m steps for course distances d0…d1. `parts[k]` holds the triangles
 * of the k-th `chunkM` metres, so stretches that exist in full detail can be left out.
 */
export function buildFarRoad(
  ctx: RoadContext,
  d0: number,
  d1: number,
  chunkM: number,
): { geometry: THREE.BufferGeometry; parts: number[][] } | null {
  const { path, layout } = ctx;
  const step = 5;
  const profile: [number, number][] = [
    [-ROAD_HALF - 2.4, -0.19],
    [-ROAD_HALF, 0],
    [ROAD_HALF, 0],
    [ROAD_HALF + 2.4, -0.19],
  ];
  const n = Math.max(1, Math.ceil((d1 - d0) / step));
  const sink = new Sink();
  const rows: Row[] = [];
  const town: number[] = [];
  for (let i = 0; i <= n; i++) {
    const d = Math.min(d1, d0 + i * step);
    const p = path.pose(d);
    rows.push({ d, x: p.x, y: p.y, z: p.z, rx: -p.tz, rz: p.tx });
    town.push(ctx.town(p.x, p.z));
  }
  sink.strip(rows, profile, town);
  const per = (profile.length - 1) * 6;
  const parts: number[][] = [];
  let any = false;
  for (let i = 0; i < n; i++) {
    const k = Math.floor((i * step) / chunkM);
    const part = (parts[k] ??= []);
    if (!drawnAt(layout, d0 + (i + 0.5) * step)) continue;
    any = true;
    part.push(...sink.idx.slice(i * per, (i + 1) * per));
  }
  const geometry = any ? sink.geometry() : null;
  return geometry ? { geometry, parts } : null;
}

/** Rounded end of the road where the course turns around. */
function turningCircle(sink: Sink, path: CoursePath, r: number): void {
  const c = path.pose(r - 0.5);
  const base = sink.pos.length / 3;
  const rim = PROFILE.slice(1);
  const SEG = 16;
  sink.pos.push(c.x, c.y + 0.02, c.z);
  sink.road.push(1.2, r, 0);
  for (let k = 0; k <= SEG; k++) {
    const phi = -Math.PI / 2 + (Math.PI * k) / SEG;
    const ax = c.tx * Math.cos(phi) - c.tz * Math.sin(phi);
    const az = c.tz * Math.cos(phi) + c.tx * Math.sin(phi);
    for (const [o, h] of rim) {
      sink.pos.push(c.x + ax * o, c.y + h, c.z + az * o);
      sink.road.push(o, r + k * 0.5, 0);
    }
  }
  const P = rim.length;
  for (let k = 0; k < SEG; k++) {
    const a = base + 1 + k * P;
    sink.idx.push(base, a, a + P);
    for (let j = 0; j < P - 1; j++)
      sink.idx.push(a + j, a + j + 1, a + P + j, a + j + 1, a + P + j + 1, a + P + j);
  }
}
