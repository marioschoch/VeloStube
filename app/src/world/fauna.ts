/**
 * Animals and people from fauna.glb (built by tools/world-assets/fauna.py), instanced per kind and animated entirely
 * in the vertex shader: grazing, walking, flapping … cost the CPU nothing.
 */
import * as THREE from 'three';
import { instanceRigged, loadRigged, riggedMaterials, ROTATE_GLSL, type RiggedAsset } from './propkit';

export type AnimalKind =
  | 'cow_brown'
  | 'cow_spotted'
  | 'calf'
  | 'sheep'
  | 'goat'
  | 'horse'
  | 'deer'
  | 'marmot'
  | 'fox'
  | 'cat'
  | 'dog'
  | 'chicken'
  | 'stork'
  | 'buzzard'
  | 'crow'
  | 'swallow'
  | 'swan'
  | 'butterfly'
  | 'hiker_a'
  | 'hiker_b'
  | 'farmer'
  | 'spectator_a'
  | 'spectator_b';

export type AnimalGait = 'graze' | 'stand' | 'walk' | 'run' | 'fly' | 'soar' | 'float' | 'cheer';

export interface AnimalItem {
  /** Ground position, heading (+z forward) and size. For fly/soar: the centre of the circuit, at flying height. */
  matrix: THREE.Matrix4;
  gait: AnimalGait;
  /** 0..1, decorrelates neighbours. */
  phase: number;
  tint?: THREE.Color;
  /** walk/run: metres it wanders to and fro along its +z, turning at the ends (0 = on the spot). */
  range?: number;
  /** walk/run: terrain rise per metre along +z, so it stays on the ground. */
  slope?: number;
  /** m/s; default depends on kind and gait. */
  speed?: number;
  /** fly/soar: radius of the circuit in metres; default depends on the kind. */
  radius?: number;
}

export interface FaunaAssets {
  kinds: Map<AnimalKind, RiggedAsset>;
}

const GAITS: readonly AnimalGait[] = ['graze', 'stand', 'walk', 'run', 'fly', 'soar', 'float', 'cheer'];

const QUADRUPED = 0;
const PERSON = 1;
const BIRD = 2;
const BUTTERFLY = 3;

interface KindSpec {
  type: number;
  /** m/s walking (birds: flying) and running. */
  walk: number;
  run: number;
  /** Metres per full leg cycle when walking. */
  stride: number;
  /** Leg swing in radians when walking. */
  swing: number;
  /** Circuit radius for flying kinds. */
  radius?: number;
  /** Wing beats per second. */
  flap?: number;
}

const quad = (walk: number, run: number, stride: number, swing = 0.42): KindSpec => ({
  type: QUADRUPED,
  walk,
  run,
  stride,
  swing,
});
const person = (walk: number, stride: number, swing = 0.48): KindSpec => ({
  type: PERSON,
  walk,
  run: walk * 2.2,
  stride,
  swing,
});
const bird = (walk: number, radius: number, flap: number, type = BIRD): KindSpec => ({
  type,
  walk,
  run: walk,
  stride: 0.4,
  swing: 0.4,
  radius,
  flap,
});

const KINDS: Record<AnimalKind, KindSpec> = {
  cow_brown: quad(0.8, 3.5, 1.5, 0.36),
  cow_spotted: quad(0.8, 3.5, 1.5, 0.36),
  calf: quad(0.8, 3.5, 0.95),
  sheep: quad(0.7, 3, 0.75),
  goat: quad(0.8, 3, 0.8),
  horse: quad(1.4, 7, 1.8),
  deer: quad(0.9, 8, 1.0),
  marmot: quad(0.4, 3, 0.3),
  fox: quad(0.9, 5, 0.65),
  cat: quad(0.6, 4, 0.45),
  dog: quad(1.2, 5, 0.75),
  chicken: { ...bird(0.35, 6, 6), stride: 0.25 },
  stork: { ...bird(8, 30, 2.2), stride: 0.7 },
  buzzard: bird(9, 32, 2.4),
  crow: bird(8, 24, 3.4),
  swallow: bird(12, 16, 7),
  swan: bird(12, 60, 2.4),
  butterfly: bird(0.8, 1.1, 6, BUTTERFLY),
  hiker_a: person(1.25, 1.45),
  hiker_b: person(1.2, 1.4),
  farmer: person(1.1, 1.35),
  spectator_a: person(1.2, 1.4),
  spectator_b: person(1.2, 1.4),
};
const KIND_IDS = Object.keys(KINDS) as AnimalKind[];
const ROWS = 3;

/** Per kind: [type, stride, swing, flap] [ear pivot xyz, body height] [graze neck angle, graze head angle, …]. */
const uKind = { value: KIND_IDS.flatMap(() => Array.from({ length: ROWS }, () => new THREE.Vector4())) };

const ANIMATE = /* glsl */ `
  uniform float uTime;
  uniform vec4 uKind[${KIND_IDS.length * ROWS}];
  attribute vec4 aRigA; // first pivot, part + gloss / 2
  attribute vec4 aRigB; // second pivot, weight
  attribute vec4 aAnim; // phase, gait + 8 * kind, speed, range or radius
  attribute float aSlope;
  ${ROTATE_GLSL}

  void animate(inout vec3 p, inout vec3 n) {
    float ph = aAnim.x * 6.2831853;
    float kind = floor(aAnim.y / 8.0 + 0.001);
    float gait = aAnim.y - 8.0 * kind;
    int row = int(kind) * ${ROWS};
    vec4 k0 = uKind[row], k1 = uKind[row + 1], k2 = uKind[row + 2];
    int part = int(aRigA.w + 0.001);
    vec3 A = aRigA.xyz, B = aRigB.xyz;
    float w1 = min(aRigB.w, 1.0), w2 = max(aRigB.w - 1.0, 0.0);
    float t = uTime + aAnim.x * 97.0;
    float size = k1.w;
    bool moving = gait > 1.5 && gait < 3.5;
    float run = gait > 2.5 ? 1.0 : 0.0;
    float step_ = moving ? 6.2831853 * aAnim.z * t / (k0.y * (1.0 + run * 1.1)) : 0.0;

    if (k0.x < 0.5) { // ---- quadruped
      // neck: down to the grass with a tug at every bite, now and then up to look around
      float mood = sin(t * 0.17 + ph) + 0.6 * sin(t * 0.291 + ph * 2.0);
      float up = gait < 0.5 ? smoothstep(0.75, 1.15, mood) : 1.0;
      float look = sin(t * 0.37 + ph) + 0.5 * sin(t * 0.83 + ph * 3.0);
      float bite = max(sin(t * 3.1 + ph), 0.0);
      float chew = sin(t * 6.0 + ph);
      float nod = moving ? sin(step_ * 2.0) * 0.05 : 0.0;
      float neckA = mix(k2.x - 0.06 * bite, nod + 0.05 * sin(t * 0.6 + ph), up);
      float headA = mix(k2.y + 0.10 * bite, 0.02 * chew + 0.08 * sin(t * 0.43 + ph), up);
      float yaw = moving ? 0.06 * look : mix(0.16, 0.38, up) * look;
      if (part == 1 || part == 7) {
        float hw = part == 7 ? 1.0 : w1;
        float h2 = part == 7 ? 1.0 : w2;
        if (part == 7) {
          vec3 e = vec3(p.x < 0.0 ? -k1.x : k1.x, k1.yz);
          float f = pow(max(sin(t * 1.3 + ph + step(0.0, p.x) * 2.0), 0.0), 12.0);
          rotY(p, n, e, sign(p.x) * w1 * (0.15 * sin(t * 0.7 + ph + p.x) + 0.7 * f * sin(t * 22.0)));
          rotZ(p, n, e, sign(p.x) * w1 * 0.25 * f);
        }
        rotZ(p, n, B, h2 * 0.14 * sin(t * 0.21 + ph) * up);
        rotX(p, n, B, h2 * headA);
        rotY(p, n, A, hw * yaw);
        rotX(p, n, A, hw * neckA);
      } else if (part == 2) {
        float busy = 0.25 + 0.75 * smoothstep(-0.2, 0.6, sin(t * 0.31 + ph * 2.0));
        float lag = w1 * 1.4;
        rotZ(p, n, A, w1 * busy * 0.55 * sin(t * 2.3 + ph - lag));
        rotX(p, n, A, w1 * (0.10 + 0.12 * sin(t * 1.1 + ph - lag) + run * 0.7 + (moving ? 0.1 : 0.0)));
      } else if (part >= 3 && part <= 6) {
        bool front = part < 5;
        bool left = part == 3 || part == 5;
        if (moving) {
          // walk: LH LF RH RF; run: hind pair and front pair almost together
          float o = run > 0.5 ? (front ? 2.6 : 0.0) + (left ? 0.0 : 0.5)
                              : (front ? 1.5708 : 0.0) + (left ? 0.0 : 3.14159);
          float s = sin(step_ - o), c = cos(step_ - o);
          float amp = k0.z * (1.0 + 0.7 * run);
          float lift = max(c, 0.0); // leg travels forward while lifted
          rotX(p, n, B, w2 * lift * (front ? 1.05 : -0.75) * (1.0 + 0.4 * run) + (front ? 0.0 : -w2 * 0.0));
          rotX(p, n, A, w1 * (-s * amp - lift * (front ? 0.25 : -0.12)));
        } else {
          // uneven stance, each animal its own
          float o = sin(ph * 3.0 + float(part) * 2.1) * 0.13;
          rotX(p, n, A, w1 * o);
          p.y += w1 * w1 * 0.4 * o * o * size * 0.5;
        }
      } else {
        // breathing belly
        p.x *= 1.0 + 0.012 * sin(t * 1.5 + ph) * smoothstep(0.0, size * 0.1, abs(p.x));
      }
      if (moving) {
        p.y += size * (run > 0.5 ? 0.09 * max(sin(step_ + 0.6), 0.0) : 0.012 * sin(step_ * 2.0));
        rotX(p, n, vec3(0.0, size * 0.7, 0.0), run * 0.09 * sin(step_ - 0.8));
        rotZ(p, n, vec3(0.0, size * 0.7, 0.0), (1.0 - run) * 0.02 * sin(step_));
      }
    } else if (k0.x < 1.5) { // ---- person
      bool cheer = gait > 6.5;
      float hop = cheer ? abs(sin(t * 5.2 + ph)) * smoothstep(-0.3, 0.5, sin(t * 0.7 + ph)) : 0.0;
      if (part == 1) {
        rotX(p, n, A, w1 * (0.05 * sin(t * 0.9 + ph) + (moving ? 0.03 * sin(step_ * 2.0) : 0.0)));
        rotY(p, n, A, w1 * 0.55 * (cheer ? 0.4 : 1.0) * sin(t * 0.45 + ph) * (moving ? 0.35 : 1.0));
      } else if (part == 3 || part == 4) {
        float side = part == 3 ? 1.0 : -1.0;
        if (cheer) {
          float wave = sin(t * 7.0 + ph + side * 0.9);
          rotZ(p, n, B, w2 * side * (0.25 + 0.45 * wave));
          rotX(p, n, A, w1 * (0.12 * sin(t * 5.2 + ph) - 0.1 * hop));
          rotZ(p, n, A, w1 * side * (0.08 + 0.12 * wave));
        } else {
          float s = moving ? sin(step_ + (side > 0.0 ? 3.14159 : 0.0)) : 0.12 * sin(t * 0.8 + ph + side);
          rotX(p, n, B, w2 * (moving ? -0.12 + 0.25 * s : 0.0));
          rotX(p, n, A, w1 * s * (moving ? k0.z * 0.85 : 0.3));
        }
      } else if (part == 5 || part == 6) {
        float o = part == 5 ? 0.0 : 3.14159;
        if (moving) {
          float s = sin(step_ - o), lift = max(cos(step_ - o), 0.0);
          rotX(p, n, B, w2 * (lift * 0.95 + 0.06));
          rotX(p, n, A, w1 * (-s * k0.z - lift * 0.22));
        } else {
          rotX(p, n, B, w2 * hop * 0.45);
          rotX(p, n, A, -w1 * hop * 0.25);
        }
      }
      if (moving) {
        p.y += size * 0.014 * (cos(step_ * 2.0) - 1.0);
        rotY(p, n, vec3(0.0), 0.06 * sin(step_) * smoothstep(size * 0.4, size * 0.8, p.y));
      } else {
        p.x += 0.012 * sin(t * 0.6 + ph) * p.y;
      }
      p.y += hop * 0.13;
    } else { // ---- birds and butterflies
      bool air = gait > 3.5 && gait < 5.5;
      bool wing = part == 3 || part == 4;
      if (k0.x > 2.5) {
        if (wing) {
          float beat = sin(t * k0.w * 6.2831853) * 0.5 + 0.5;
          float a = air ? mix(-0.35, 1.25, beat) : mix(0.5, 1.4, smoothstep(-0.4, 0.9, sin(t * 1.7 + ph)));
          rotZ(p, n, A, (part == 3 ? 1.0 : -1.0) * w1 * a);
        }
      } else if (wing) {
        float side = part == 3 ? 1.0 : -1.0;
        float a = 0.0, b = 0.0;
        if (air) {
          // soar: held in a flat V; fly: bursts of beats between glides
          float burst = gait > 4.5 ? 0.18 * smoothstep(0.93, 1.0, sin(t * 0.23 + ph))
                                   : smoothstep(-0.7, 0.1, sin(t * 0.9 + ph));
          float q = t * k0.w * 6.2831853;
          a = mix(0.10, 0.55 * sin(q) + 0.12, burst);
          b = mix(-0.04, 0.5 * sin(q - 1.1) - 0.1, burst);
        } else {
          p = A; // wings are painted on the body while standing
        }
        rotZ(p, n, B, side * w2 * b);
        rotZ(p, n, A, side * w1 * a);
      } else if (part == 1) {
        float peck = gait < 0.5 ? smoothstep(0.1, 0.4, sin(t * 0.9 + ph)) : 0.0;
        float dip = peck * (0.82 + 0.18 * sin(t * 9.0 + ph));
        rotX(p, n, B, w2 * (dip * k2.y + (air ? 0.0 : 0.07 * sin(t * 0.7 + ph))));
        rotY(p, n, A, w1 * (air ? 0.0 : 0.5 * (1.0 - peck)) * floor(sin(t * 0.5 + ph) * 2.5 + 0.5) * 0.5);
        rotX(p, n, A, w1 * dip * k2.x);
        if (moving) p.z += w1 * 0.05 * size * sin(step_ * 2.0);
      } else if (part == 5 || part == 6) {
        if (air) rotX(p, n, A, w1 * 1.35);
        else if (moving) rotX(p, n, A, w1 * k0.z * sin(step_ + (part == 5 ? 0.0 : 3.14159)));
      } else if (part == 2) {
        rotX(p, n, A, w1 * 0.06 * sin(t * 1.3 + ph));
      }
      if (gait > 5.5) {
        p.y += 0.012 * sin(t * 1.1 + ph);
        rotX(p, n, vec3(0.0), 0.02 * sin(t * 0.9 + ph));
        rotZ(p, n, vec3(0.0), 0.02 * sin(t * 1.2 + ph));
      }
      if (air) {
        float R = aAnim.w;
        float a = t * aAnim.z / R;
        vec3 at, v;
        float bank;
        if (gait > 4.5) { // soar in a slow circle, drifting up and down
          at = vec3(cos(a), 0.10 * sin(a * 0.31), sin(a)) * R;
          v = vec3(-sin(a), 0.0, cos(a));
          bank = -0.36;
        } else if (k0.x > 2.5) { // flutter
          at = vec3(sin(a) + 0.35 * sin(a * 2.7 + 1.0), 0.3 * sin(a * 3.3) + 0.12 * sin(a * 9.0), cos(a * 1.31) + 0.3 * sin(a * 3.1)) * R;
          v = vec3(cos(a) + 0.945 * cos(a * 2.7 + 1.0), 0.0, -1.31 * sin(a * 1.31) + 0.93 * cos(a * 3.1));
          bank = 0.0;
        } else { // figure of eight
          at = vec3(cos(a) * 1.4, 0.22 * sin(a * 1.7 + ph), sin(2.0 * a) * 0.7) * R;
          v = vec3(-sin(a) * 1.4, 0.22 * 1.7 * cos(a * 1.7 + ph), cos(2.0 * a) * 1.4);
          vec2 d = normalize(v.xz);
          vec2 acc = vec2(-cos(a) * 1.4, -sin(2.0 * a) * 2.8);
          bank = clamp((d.y * acc.x - d.x * acc.y) * -0.5, -0.9, 0.9);
        }
        rotZ(p, n, vec3(0.0), bank);
        rotX(p, n, vec3(0.0), -atan(v.y, length(v.xz)));
        rotY(p, n, vec3(0.0), atan(v.x, v.z));
        p += at;
      }
    }

    if (moving && aAnim.w > 0.0) { // to and fro with a U-turn at the ends
      float u = mod(aAnim.z * t / aAnim.w + aAnim.x * 2.0, 2.0);
      float e = min(size * 0.7 / aAnim.w, 0.45);
      float turn = smoothstep(-e, e, u) - 1.0 + smoothstep(1.0 - e, 1.0 + e, u) + smoothstep(2.0 - e, 2.0 + e, u);
      rotY(p, n, vec3(0.0), 3.14159265 * turn);
      float tri = u < 1.0 ? u : 2.0 - u;
      float z = (tri - 0.5) * aAnim.w;
      p.z += z;
      p.y += z * aSlope;
    }
  }
`;

const { material, depth } = riggedMaterials(
  'fauna',
  ANIMATE,
  { uKind },
  /* glsl */ `
  diffuseColor.rgb *= 1.0 - 0.22 * uWet;`,
);

type Pivot = [number, number, number];
const ORIGIN: Pivot = [0, 0, 0];

function pivots(extras: Record<string, unknown>, part: number, left: boolean): [Pivot, Pivot] {
  const get = (k: string): Pivot => {
    const v = (extras[k] as Pivot | undefined) ?? ORIGIN;
    return [left ? v[0] : -v[0], v[1], v[2]];
  };
  switch (part) {
    case 1:
    case 7:
      return [get('neck'), get('poll')];
    case 2:
      return [get('tail'), ORIGIN];
    case 3:
    case 4:
      return [get('fhip'), get('fknee')];
    case 5:
    case 6:
      return [get('bhip'), get('bknee')];
    default:
      return [ORIGIN, ORIGIN];
  }
}

let cache: Promise<FaunaAssets> | undefined;

/** Load fauna.glb once; later calls share the result. */
export function loadFauna(): Promise<FaunaAssets> {
  cache ??= loadRigged(new URL('./assets/fauna.glb', import.meta.url).href, pivots).then((all) => {
    const kinds = new Map<AnimalKind, RiggedAsset>();
    KIND_IDS.forEach((kind, i) => {
      const asset = all.get(kind);
      if (!asset) return;
      kinds.set(kind, asset);
      const spec = KINDS[kind];
      const ear = (asset.extras.ear as Pivot | undefined) ?? ORIGIN;
      const graze = (asset.extras.graze as [number, number] | undefined) ?? [0, 0];
      uKind.value[i * ROWS]!.set(spec.type, spec.stride, spec.swing, spec.flap ?? 0);
      uKind.value[i * ROWS + 1]!.set(ear[0], ear[1], ear[2], (asset.extras.height as number) ?? asset.size.y);
      uKind.value[i * ROWS + 2]!.set(graze[0], graze[1], 0, 0);
    });
    return { kinds };
  });
  return cache;
}

/**
 * One draw call for all `items` of a kind. `dispose()` of the result frees only the per-instance buffers; the shared
 * vertex data stays on the GPU for the next chunk.
 */
export function createAnimals(
  a: FaunaAssets,
  kind: AnimalKind,
  items: readonly AnimalItem[],
  shadows: boolean,
): THREE.InstancedMesh {
  const asset = a.kinds.get(kind);
  if (!asset) throw new Error(`fauna.glb has no "${kind}"`);
  const spec = KINDS[kind];
  const id = KIND_IDS.indexOf(kind);
  const anim = new Float32Array(items.length * 4);
  const slope = new Float32Array(items.length);
  let reach = 0;
  items.forEach((it, i) => {
    const gait = GAITS.indexOf(it.gait);
    const air = it.gait === 'fly' || it.gait === 'soar';
    const moves = it.gait === 'walk' || it.gait === 'run';
    const path = air ? (it.radius ?? spec.radius ?? 10) : moves ? (it.range ?? 0) : 0;
    anim[i * 4] = it.phase;
    anim[i * 4 + 1] = gait + GAITS.length * id;
    anim[i * 4 + 2] = it.speed ?? (it.gait === 'run' ? spec.run : spec.walk);
    anim[i * 4 + 3] = path;
    slope[i] = it.slope ?? 0;
    reach = Math.max(reach, air ? path * 1.6 : path * 0.5 * (1 + Math.abs(slope[i]!)));
  });
  const mesh = instanceRigged(
    asset,
    material,
    depth,
    items.length,
    {
      aAnim: new THREE.InstancedBufferAttribute(anim, 4),
      aSlope: new THREE.InstancedBufferAttribute(slope, 1),
    },
    shadows,
  );
  items.forEach((it, i) => mesh.setMatrixAt(i, it.matrix));
  if (items.some((it) => it.tint)) {
    const white = new THREE.Color(1, 1, 1);
    items.forEach((it, i) => mesh.setColorAt(i, it.tint ?? white));
  }
  // the shader moves vertices beyond the rest pose: keep them inside the culling sphere
  mesh.computeBoundingSphere();
  mesh.boundingSphere!.radius += reach + asset.size.y * 0.4;
  return mesh;
}
