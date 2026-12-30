/**
 * Roadside props, buildings' small friends and vehicles from props.glb (built by tools/world-assets/props.py).
 * One draw call per kind, one shared material, everything that moves is moved in the vertex shader.
 *
 * Also home of the plumbing shared with fauna.ts: loading rigged GLBs and instancing them without copying geometry.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { worldMaterial } from './atmosphere';

type Vec3 = readonly [number, number, number];

// ---- shared rig plumbing ----

export interface RiggedAsset {
  /** Shared vertex data. Never dispose while instances live; `instanceRigged` only borrows its attributes. */
  geometry: THREE.BufferGeometry;
  /** Far fewer triangles over the same vertices, for the distance. */
  coarse: THREE.BufferAttribute;
  size: THREE.Vector3;
  /** Pivots and constants written by the Blender script (glTF node extras). */
  extras: Record<string, unknown>;
}

function floatAttribute(
  src: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
): THREE.BufferAttribute {
  const out = new Float32Array(src.count * 3);
  for (let i = 0; i < src.count; i++) {
    out[i * 3] = src.getX(i);
    out[i * 3 + 1] = src.getY(i);
    out[i * 3 + 2] = src.getZ(i);
  }
  return new THREE.BufferAttribute(out, 3);
}

/**
 * Second index buffer over the same vertices: corners in the same grid cell, with the same rig part and roughly the
 * same colour, fall together and the collapsed triangles are dropped.
 */
export function coarseIndex(g: THREE.BufferGeometry, cell: number): THREE.BufferAttribute {
  const pos = g.getAttribute('position');
  const col = g.getAttribute('color');
  const rig = g.getAttribute('aRigA');
  const index = g.index!;
  const first = new Map<string, number>();
  const to = new Uint32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const light = col ? Math.round(Math.cbrt(col.getX(i) + col.getY(i) + col.getZ(i)) * 2) : 0;
    const q = (v: number) => Math.round(v / cell);
    const key = `${q(pos.getX(i))},${q(pos.getY(i))},${q(pos.getZ(i))},${rig ? Math.floor(rig.getW(i)) : 0},${light}`;
    const seen = first.get(key);
    if (seen === undefined) first.set(key, i);
    to[i] = seen ?? i;
  }
  const out: number[] = [];
  const done = new Set<string>();
  const at = (i: number) => `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
  for (let t = 0; t + 2 < index.count; t += 3) {
    const a = to[index.getX(t)]!;
    const b = to[index.getX(t + 1)]!;
    const c = to[index.getX(t + 2)]!;
    if (a === b || b === c || a === c) continue;
    const [pa, pb, pc] = [at(a), at(b), at(c)];
    if (pa === pb || pb === pc || pa === pc) continue;
    const key = [pa, pb, pc].sort().join('|');
    if (done.has(key)) continue;
    done.add(key);
    out.push(a, b, c);
  }
  return new THREE.BufferAttribute(pos.count > 65535 ? new Uint32Array(out) : new Uint16Array(out), 1);
}

/** Pick the detail of an instanced rigged mesh by the distance (m) of its nearest part. */
export function setRiggedDetail(mesh: THREE.InstancedMesh, near: boolean): void {
  const lods = mesh.userData.lods as [THREE.BufferAttribute, THREE.BufferAttribute] | undefined;
  if (!lods) return;
  const want = lods[near ? 0 : 1];
  if (mesh.geometry.index !== want) mesh.geometry.setIndex(want);
}

/**
 * Load a GLB with one mesh per node and pack its rig into two vec4 attributes:
 * aRigA = first pivot xyz, part + gloss / 2 · aRigB = second pivot xyz, weight.
 */
export async function loadRigged(
  url: string,
  pivots: (extras: Record<string, unknown>, part: number, left: boolean, w: number) => readonly [Vec3, Vec3],
): Promise<Map<string, RiggedAsset>> {
  const gltf = await new GLTFLoader().loadAsync(url);
  const out = new Map<string, RiggedAsset>();
  for (const node of gltf.scene.children) {
    const src = (node as THREE.Mesh).geometry;
    const extras = node.userData as Record<string, unknown>;
    const get = (n: string) => src.getAttribute(n) as THREE.BufferAttribute | undefined;
    const position = get('position')!;
    const part = get('_part')!;
    const weight = get('_w')!;
    const gloss = get('_gloss');
    const rigA = new Float32Array(position.count * 4);
    const rigB = new Float32Array(position.count * 4);
    for (let i = 0; i < position.count; i++) {
      const p = part.getX(i);
      const [a, b] = pivots(extras, p, position.getX(i) >= 0, weight.getX(i));
      rigA.set(a, i * 4);
      rigA[i * 4 + 3] = p + 0.499 * (gloss?.getX(i) ?? 0);
      rigB.set(b, i * 4);
      rigB[i * 4 + 3] = weight.getX(i);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.name = node.name;
    geometry.setIndex(src.index);
    geometry.setAttribute('position', position);
    geometry.setAttribute('normal', floatAttribute(get('normal')!));
    geometry.setAttribute('color', floatAttribute(get('color')!));
    geometry.setAttribute('aRigA', new THREE.BufferAttribute(rigA, 4));
    geometry.setAttribute('aRigB', new THREE.BufferAttribute(rigB, 4));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const size = geometry.boundingBox!.getSize(new THREE.Vector3());
    const coarse = coarseIndex(
      geometry,
      THREE.MathUtils.clamp(size.length() / (node.name === 'stone_wall' ? 7 : 14), 0.05, 0.9),
    );
    out.set(node.name, { geometry, coarse, size, extras });
  }
  return out;
}

/**
 * InstancedMesh that borrows the shared vertex attributes and owns only per-instance data. three.js frees every
 * attribute of a disposed geometry, so `dispose()` detaches the borrowed ones first: the shared asset stays on the
 * GPU for the next chunk.
 */
export function instanceRigged(
  asset: RiggedAsset,
  material: THREE.Material,
  depthMaterial: THREE.Material,
  count: number,
  instanced: Record<string, THREE.InstancedBufferAttribute>,
  shadows: boolean,
): THREE.InstancedMesh {
  const g = new THREE.BufferGeometry();
  const shared = asset.geometry;
  const borrowed = Object.keys(shared.attributes);
  g.setIndex(shared.index);
  for (const n of borrowed) g.setAttribute(n, shared.getAttribute(n));
  for (const [n, a] of Object.entries(instanced)) g.setAttribute(n, a);
  g.boundingBox = shared.boundingBox;
  g.boundingSphere = shared.boundingSphere;
  const mesh = new THREE.InstancedMesh(g, material, count);
  mesh.name = shared.name;
  mesh.userData.lods = [shared.index, asset.coarse];
  mesh.castShadow = shadows;
  mesh.receiveShadow = shadows;
  mesh.customDepthMaterial = depthMaterial;
  mesh.dispose = () => {
    for (const n of borrowed) g.deleteAttribute(n);
    g.setIndex(null);
    g.dispose();
    THREE.InstancedMesh.prototype.dispose.call(mesh);
    return mesh;
  };
  return mesh;
}

/** Rotate p (about pivot o) and n around a principal axis. Positive angles: x = nose down, y = turn left, z = roll left up. */
export const ROTATE_GLSL = /* glsl */ `
  void rotX(inout vec3 p, inout vec3 n, vec3 o, float a) {
    float c = cos(a), s = sin(a);
    mat2 m = mat2(c, s, -s, c);
    p.yz = m * (p.yz - o.yz) + o.yz;
    n.yz = m * n.yz;
  }
  void rotY(inout vec3 p, inout vec3 n, vec3 o, float a) {
    float c = cos(a), s = sin(a);
    mat2 m = mat2(c, -s, s, c);
    p.xz = m * (p.xz - o.xz) + o.xz;
    n.xz = m * n.xz;
  }
  void rotZ(inout vec3 p, inout vec3 n, vec3 o, float a) {
    float c = cos(a), s = sin(a);
    mat2 m = mat2(c, s, -s, c);
    p.xy = m * (p.xy - o.xy) + o.xy;
    n.xy = m * n.xy;
  }
`;

/** Hook `void animate(inout vec3 p, inout vec3 n)` into a built-in vertex shader (colour or depth pass). */
export function patchVertex(shader: { vertexShader: string }, glsl: string): void {
  const lit = shader.vertexShader.includes('#include <defaultnormal_vertex>');
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${glsl}`);
  if (lit) {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\n  vec3 animated = position;\n  animate(animated, objectNormal);\n  objectNormal = normalize(objectNormal);',
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = animated;');
  } else {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      'vec3 transformed = position;\n  vec3 animatedNormal = normal;\n  animate(transformed, animatedNormal);',
    );
  }
}

/** Lambert + depth material pair for one module; `surface` is GLSL that may edit diffuseColor (nWorld is given). */
export function riggedMaterials(
  key: string,
  glsl: string,
  uniforms: Record<string, THREE.IUniform>,
  surface: string,
  finish = '',
): { material: THREE.MeshLambertMaterial; depth: THREE.MeshDepthMaterial } {
  const material = worldMaterial(
    new THREE.MeshLambertMaterial({ vertexColors: true }),
    `${key}`,
    (shader) => {
      patchVertex(shader, glsl);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vGloss;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n  vGloss = fract(aRigA.w) * 2.0;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uSnow;\nuniform float uWet;\nvarying float vGloss;',
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>\n  vec3 nWorld = normalize((vec4(normalize(vNormal), 0.0) * viewMatrix).xyz);\n${surface}`,
        )
        .replace('#include <opaque_fragment>', `${finish}\n#include <opaque_fragment>`);
    },
    uniforms,
  );
  const depth = worldMaterial(
    new THREE.MeshDepthMaterial(),
    `${key}-depth`,
    (shader) => patchVertex(shader, glsl),
    uniforms,
  );
  return { material, depth };
}

// ---- props ----

export type PropKind =
  | 'hay_bale_round'
  | 'hay_bale_wrapped'
  | 'wooden_fence'
  | 'fence_post'
  | 'stone_wall'
  | 'guardrail'
  | 'delineator'
  | 'street_lamp'
  | 'bench'
  | 'wayside_cross'
  | 'fountain'
  | 'wood_pile'
  | 'rock_a'
  | 'rock_b'
  | 'rock_c'
  | 'hiking_sign'
  | 'bus_stop'
  | 'car_parked_a'
  | 'car_parked_b'
  | 'flag_pole'
  | 'hot_air_balloon'
  | 'paraglider'
  | 'sailboat'
  | 'lake_steamer'
  | 'rowing_boat'
  | 'gondola'
  | VehicleKind;

export type VehicleKind = 'car_red' | 'car_blue' | 'car_white' | 'postbus' | 'tractor' | 'motorbike';

export interface PropAssets {
  kinds: Map<PropKind, RiggedAsset>;
}

const RIGID = 0;
const ON_WATER = 1;
const IN_AIR = 2;

/** Idle motion added in the shader: boats bob and roll, balloons and paragliders sway. */
const MOTION: Partial<Record<PropKind, number>> = {
  sailboat: ON_WATER,
  rowing_boat: ON_WATER,
  hot_air_balloon: IN_AIR,
  paraglider: IN_AIR,
  gondola: IN_AIR,
};

/**
 * Bounding size in metres of each model (x, y incl. buried posts, z). Sections repeat along z every 3 m (fence, wall)
 * or 4 m (guard rail); the wall's stones interlock, so its box is a little longer.
 */
export const PROP_SIZE: Record<PropKind, { w: number; h: number; l: number }> = {
  hay_bale_round: { w: 1.24, h: 1.22, l: 1.32 },
  hay_bale_wrapped: { w: 1.26, h: 1.2, l: 1.25 },
  wooden_fence: { w: 0.18, h: 1.53, l: 3 },
  fence_post: { w: 0.1, h: 1.35, l: 0.06 },
  stone_wall: { w: 0.66, h: 0.78, l: 3.3 },
  guardrail: { w: 0.16, h: 0.97, l: 4 },
  delineator: { w: 0.12, h: 1.28, l: 0.09 },
  street_lamp: { w: 0.24, h: 6.2, l: 1.63 },
  bench: { w: 1.75, h: 0.87, l: 0.55 },
  wayside_cross: { w: 1.49, h: 3.11, l: 0.63 },
  fountain: { w: 1, h: 2.16, l: 2.68 },
  wood_pile: { w: 1.25, h: 1.31, l: 2.7 },
  rock_a: { w: 1.54, h: 0.9, l: 1.1 },
  rock_b: { w: 0.89, h: 0.55, l: 0.68 },
  rock_c: { w: 2.49, h: 1.6, l: 1.94 },
  hiking_sign: { w: 1.39, h: 2.75, l: 0.08 },
  bus_stop: { w: 4.03, h: 2.75, l: 1.91 },
  car_parked_a: { w: 2.01, h: 1.46, l: 4.08 },
  car_parked_b: { w: 2.05, h: 1.52, l: 4.69 },
  flag_pole: { w: 1.96, h: 8.14, l: 0.44 },
  hot_air_balloon: { w: 14.94, h: 20.77, l: 14.94 },
  paraglider: { w: 8.87, h: 7.52, l: 2.65 },
  sailboat: { w: 2.3, h: 9.55, l: 6.8 },
  lake_steamer: { w: 8.9, h: 12.3, l: 46 },
  rowing_boat: { w: 4.27, h: 0.7, l: 4.22 },
  gondola: { w: 1.85, h: 4.15, l: 1.76 },
  car_red: { w: 2.01, h: 1.46, l: 4.08 },
  car_blue: { w: 2.05, h: 1.52, l: 4.69 },
  car_white: { w: 2.12, h: 1.7, l: 4.45 },
  postbus: { w: 2.91, h: 3.26, l: 10.64 },
  tractor: { w: 1.84, h: 2.46, l: 3.44 },
  motorbike: { w: 0.73, h: 1.78, l: 2.14 },
};

const PROP_ANIMATE = /* glsl */ `
  uniform float uTime;
  uniform vec3 uWind;
  attribute vec4 aRigA; // pivot, part + gloss / 2
  attribute vec4 aRigB; // flag: x = length; wheel: x = radius; w = weight
  attribute vec3 aProp; // metres rolled, phase, motion
  ${ROTATE_GLSL}

  void animate(inout vec3 p, inout vec3 n) {
    int part = int(aRigA.w + 0.001);
    float t = uTime + aProp.y * 53.0;
    if (part == 10) {
      rotX(p, n, aRigA.xyz, aProp.x / aRigB.x);
    } else if (part == 8) {
      // flag: swings round its pole with the wind, droops when calm, ripples run outwards
      mat3 toWorld = mat3(modelMatrix * instanceMatrix);
      vec3 d = vec3(uWind.x, 0.0, uWind.y) * toWorld;
      d = normalize(vec3(d.x, 0.0, d.z) + vec3(1e-4, 0.0, 0.0));
      vec3 side = vec3(-d.z, 0.0, d.x);
      float u = aRigB.w;
      float droop = mix(1.15, 0.10, smoothstep(0.0, 0.45, uWind.z)) * (0.9 + 0.1 * sin(t * 0.9));
      float q = u * 7.5 - t * (3.5 + 7.0 * uWind.z) + p.y * 1.3;
      float amp = aRigB.x * (0.05 + 0.05 * uWind.z) * u;
      float len = aRigB.x * u;
      p.xz = aRigA.xz + d.xz * len * cos(droop) + side.xz * (amp * sin(q) + 0.25 * len * sin(t * 0.6) * (1.0 - uWind.z));
      p.y -= len * sin(droop);
      n = normalize(side - d * (amp * 7.5 / aRigB.x) * cos(q)) * sign(n.z);
    }
    if (aProp.z > 1.5) {
      vec3 top = vec3(0.0, aRigB.y, 0.0);
      rotZ(p, n, top, 0.035 * sin(t * 0.53));
      rotX(p, n, top, 0.03 * sin(t * 0.41 + 1.0));
      p.y += 0.5 * sin(t * 0.23);
    } else if (aProp.z > 0.5) {
      float swell = 0.4 + uWind.z;
      rotZ(p, n, vec3(0.0), swell * (0.05 * sin(t * 1.1) + 0.02 * sin(t * 1.9)));
      rotX(p, n, vec3(0.0), swell * 0.025 * sin(t * 0.8 + 2.0));
      p.y += swell * 0.05 * sin(t * 0.9 + 1.0);
    }
  }
`;

const PROP_SURFACE = /* glsl */ `
  diffuseColor.rgb *= 1.0 - 0.28 * uWet * (1.0 - vGloss);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.86, 0.92), smoothstep(0.35, 0.8, nWorld.y) * uSnow * step(vGloss, 0.95));`;

/** Clear coat for paint and glass: the sky mirrored by Fresnel plus a sun glint, no environment map needed. */
const PROP_FINISH = /* glsl */ `
  if (vGloss > 0.01) {
    vec3 toEye = -normalize(vFogRay);
    vec3 mirror = reflect(-toEye, nWorld);
    float fresnel = 0.05 + 0.75 * pow(1.0 - max(dot(nWorld, toEye), 0.0), 4.0);
    vec3 sky = mix(vec3(0.10, 0.12, 0.08), mix(uHaze * 1.1, uHaze * vec3(0.45, 0.6, 0.85), clamp(mirror.y, 0.0, 1.0)), smoothstep(-0.08, 0.08, mirror.y));
    outgoingLight = mix(outgoingLight, sky, fresnel * vGloss);
    outgoingLight += uHazeSun * vGloss * 3.0 * pow(max(dot(mirror, uSunDir), 0.0), 220.0);
  }`;

const props = riggedMaterials('propkit', PROP_ANIMATE, {}, PROP_SURFACE, PROP_FINISH);

let propCache: Promise<PropAssets> | undefined;

/** Load props.glb once; later calls share the result. */
export function loadProps(): Promise<PropAssets> {
  propCache ??= loadRigged(new URL('./assets/props.glb', import.meta.url).href, (extras, part, _left, w) => {
    const top = (extras.hang as number | undefined) ?? 0;
    if (part === 10) {
      const wheel = (extras.wheels as [number, number, number, number][])[Math.round(w)]!;
      return [
        [wheel[0], wheel[1], wheel[2]],
        [wheel[3], top, 0],
      ];
    }
    if (part === 8) return [extras.flag as Vec3, [extras.flagLength as number, top, 0]];
    return [
      [0, 0, 0],
      [1, top, 0],
    ];
  }).then((kinds) => ({ kinds: kinds as Map<PropKind, RiggedAsset> }));
  return propCache;
}

function build(
  a: PropAssets,
  kind: PropKind,
  matrices: readonly THREE.Matrix4[],
  shadows: boolean,
  tint?: readonly THREE.Color[],
): { mesh: THREE.InstancedMesh; state: THREE.InstancedBufferAttribute } {
  const asset = a.kinds.get(kind);
  if (!asset) throw new Error(`props.glb has no "${kind}"`);
  const motion = MOTION[kind] ?? RIGID;
  const state = new THREE.InstancedBufferAttribute(new Float32Array(matrices.length * 3), 3);
  matrices.forEach((_, i) => state.setXYZ(i, 0, (i * 0.618034) % 1, motion));
  const mesh = instanceRigged(asset, props.material, props.depth, matrices.length, { aProp: state }, shadows);
  matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
  tint?.forEach((c, i) => mesh.setColorAt(i, c));
  mesh.computeBoundingSphere();
  if (motion || asset.extras.flag) mesh.boundingSphere!.radius += 2;
  return { mesh, state };
}

/**
 * One draw call for all `matrices` of a kind; `tint` multiplies the vertex colours per instance. `dispose()` frees
 * only the per-instance buffers.
 */
export function createProps(
  a: PropAssets,
  kind: PropKind,
  matrices: readonly THREE.Matrix4[],
  shadows: boolean,
  tint?: readonly THREE.Color[],
): THREE.InstancedMesh {
  return build(a, kind, matrices, shadows, tint).mesh;
}

export interface Vehicle {
  /** Move and turn this (+z = driving direction, origin on the road under the middle of the car). */
  object: THREE.Object3D;
  /** Total distance driven in metres: turns the wheels without slip. */
  roll(metres: number): void;
  dispose(): void;
}

/** A single moving vehicle (one draw call). */
export function createVehicle(a: PropAssets, kind: VehicleKind, shadows: boolean): Vehicle {
  const { mesh, state } = build(a, kind, [new THREE.Matrix4()], shadows);
  state.setUsage(THREE.DynamicDrawUsage);
  return {
    object: mesh,
    roll(metres) {
      state.setX(0, metres % 1000);
      state.needsUpdate = true;
    },
    dispose() {
      mesh.dispose();
    },
  };
}
