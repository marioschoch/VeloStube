/**
 * Vegetation: near trees (real branch cards), far trees (impostor quads) and ground cover (upright cards).
 * All shapes and pictures come from tools/world-assets/flora.py. Everything is alpha-tested, never blended.
 *
 * Disposing: impostor and plant meshes own their geometry, `mesh.geometry.dispose()` frees all of it. A LOD0 mesh
 * shares its geometry: call `mesh.dispose()` on it (instance matrices and colours), never `geometry.dispose()`.
 * Materials and textures belong to the cached FloraAssets.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WIND_GLSL, worldMaterial } from './atmosphere';

export const TREE_KINDS = [
  'spruce_a',
  'spruce_b',
  'larch',
  'beech',
  'oak',
  'fruit',
  'birch',
  'bush',
] as const;
export type TreeKind = (typeof TREE_KINDS)[number];

export const PLANT_KINDS = [
  'grass_short',
  'grass_mid',
  'grass_seed',
  'grass_dry',
  'clover',
  'poppy',
  'cornflower',
  'daisy',
  'dandelion',
  'buttercup',
  'sage',
  'gentian',
  'alpenrose',
  'edelweiss',
  'wheat',
  'barley',
  'maize',
  'sunflower',
  'rapeseed',
  'reed',
  'fern',
] as const;
export type PlantKind = (typeof PLANT_KINDS)[number];

interface TreeMeta {
  /** Two views, uv rectangles u0 v0 u1 v1 with v downwards. */
  cells: number[][];
  /** Quad width and bottom/top edge, relative to the tree height. */
  w: number;
  y0: number;
  y1: number;
  /** Natural height (m) and crown radius relative to the height. */
  height: number;
  radius: number;
}
interface PlantMeta {
  uv: number[];
  /** Card size in metres at scale 1. */
  w: number;
  h: number;
  category: 'grass' | 'flower' | 'alpine' | 'crop' | 'shore' | 'forest';
  /** 0 stiff … 1 bends easily. */
  flex: number;
}
export interface FloraMeta {
  trees: Record<TreeKind, TreeMeta>;
  plants: Record<PlantKind, PlantMeta>;
}

export interface FloraAssets {
  meta: FloraMeta;
  /** Unit-height meshes (y 0…1). */
  trees: Record<TreeKind, THREE.BufferGeometry>;
  leaves: THREE.Texture;
  impostors: THREE.Texture;
  impostorNormals: THREE.Texture;
  plants: THREE.Texture;
  treeMaterial: THREE.MeshLambertMaterial;
  treeDepthMaterial: THREE.MeshDepthMaterial;
  impostorMaterial: THREE.MeshLambertMaterial;
  plantMaterial: THREE.MeshLambertMaterial;
}

export interface TreeInstance {
  kind: TreeKind;
  x: number;
  y: number;
  z: number;
  /** Height (m). */
  h: number;
  /** Width factor, 1 = natural proportions (0 … 2). */
  w: number;
  /** -1 darker, bluer … 0 … 1 lighter, yellower. */
  tint: number;
  /** Radians. */
  rot: number;
}

export interface PlantInstance {
  kind: PlantKind;
  x: number;
  y: number;
  z: number;
  /** 1 = real-world size. */
  scale: number;
  rot: number;
  /** Linear multiplier per channel, 0 … 2. */
  tint: THREE.Color;
  /** Ground normal x/z (default flat), so plants on slopes are lit like the slope. */
  nx?: number;
  nz?: number;
}

export const floraUniforms = {
  /** Distance (m) at which near trees hand over to impostors, over about 8 m. */
  uTreeLodDist: { value: 70 },
  /** Ground cover shrinks away between these distances (m). */
  uPlantFade: { value: new THREE.Vector2(35, 55) },
};

const LOD_BAND = 2;

const COMMON_VERTEX = /* glsl */ `
${WIND_GLSL}
uniform float uTreeLodDist;
uniform float uSnow;
// 1 = near model … 0 = impostor
float treeLod(vec3 org) {
  return 1.0 - smoothstep(uTreeLodDist - ${LOD_BAND}.0, uTreeLodDist + ${LOD_BAND}.0, distance(org.xz, cameraPosition.xz));
}
// the whole tree leans; y is the relative height
vec3 treeSway(vec3 org, float y, float h) {
  return windSway(org, y * y * min(h * 0.045, 1.2));
}
`;

const COMMON_FRAGMENT = /* glsl */ `
uniform float uSnow;
uniform float uWet;
float screenDither() {
  return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
}
// Cut-out alpha that keeps its coverage in the smaller mips and has a one-pixel edge.
float cutoutAlpha(float a, vec2 texel, float gain) {
  vec2 dx = dFdx(texel), dy = dFdy(texel);
  float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  a *= 1.0 + lod * gain;
  float edge = max(fwidth(a), 0.02);
  return a < 0.2 ? 0.0 : (a - 0.45) / edge + 0.5; // steep edges would leave specks where a is 0
}
vec3 weatherFoliage(vec3 c, float up, float grain) {
  c *= 1.0 - 0.28 * uWet;
  return mix(c, vec3(0.80, 0.85, 0.92), uSnow * smoothstep(0.2, 0.85, up + (grain - 0.35) * 0.9) * 0.92);
}
`;

const CUTOUT = /* glsl */ `
#ifdef ALPHA_TO_COVERAGE
  if (diffuseColor.a <= 0.0) discard;
  diffuseColor.a = min(diffuseColor.a, 1.0);
#else
  if (diffuseColor.a < 0.5) discard;
#endif
`;

/** Soft-wrapped Lambert plus light shining through the leaves when looking towards the sun. */
const FOLIAGE_LIGHT = /* glsl */ `
void RE_Direct_Foliage( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
  float wrap = saturate((dot(geometryNormal, directLight.direction) + FOLIAGE_WRAP) / (1.0 + FOLIAGE_WRAP));
  float back = saturate(dot(-geometryViewDir, directLight.direction));
  back = back * back * back * foliageThin;
  vec3 e = directLight.color * (wrap + back * vec3(0.62, 0.55, 0.2));
  reflectedLight.directDiffuse += e * BRDF_Lambert( material.diffuseColor );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Foliage
`;

function swap(src: string, chunk: string, by: string): string {
  if (!src.includes(chunk)) throw new Error(`flora: shader chunk ${chunk} not found`);
  return src.replace(chunk, by);
}

function lightFoliage(fragment: string, wrap: number): string {
  let f = swap(
    fragment,
    '#include <lights_lambert_pars_fragment>',
    `#include <lights_lambert_pars_fragment>\n#define FOLIAGE_WRAP ${wrap.toFixed(2)}\nfloat foliageThin = 1.0;\n${FOLIAGE_LIGHT}`,
  );
  f = swap(f, '#include <alphatest_fragment>', CUTOUT);
  return f;
}

const TREE_POSITION = /* glsl */ `
  vec4 treeWorld = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vec3 treeOrg = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float treeH = length(instanceMatrix[1].xyz);
  treeWorld.xyz += treeSway(treeOrg, max(position.y, 0.0), treeH)
    + windSway(treeWorld.xyz * 1.7, aTint.a * min(0.3, treeH * 0.03));
  vec4 mvPosition = viewMatrix * treeWorld;
  gl_Position = projectionMatrix * mvPosition;
`;

function makeTreeMaterial(map: THREE.Texture): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide });
  return worldMaterial(
    m,
    'flora-tree',
    (s) => {
      let v = swap(
        s.vertexShader,
        'void main() {',
        `attribute vec4 aTint;\nvarying vec3 vTreeTint;\nvarying vec2 vTreeLodUp;\n${COMMON_VERTEX}\nvoid main() {`,
      );
      v = swap(
        v,
        '#include <project_vertex>',
        `${TREE_POSITION}
        vTreeTint = aTint.rgb * 2.0;
        vTreeLodUp = vec2(treeLod(treeOrg), transformNormalByInverseViewMatrix(transformedNormal, viewMatrix).y);
        if (vTreeLodUp.x <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`,
      );
      s.vertexShader = swap(v, '#include <worldpos_vertex>', 'vec4 worldPosition = treeWorld;');
      let f = swap(
        s.fragmentShader,
        'void main() {',
        `varying vec3 vTreeTint;\nvarying vec2 vTreeLodUp;\n${COMMON_FRAGMENT}\nvoid main() {`,
      );
      f = swap(
        f,
        '#include <map_fragment>',
        /* glsl */ `
        if (screenDither() >= vTreeLodUp.x) discard;
        vec4 tx = texture2D(map, vMapUv);
        bool isBark = vMapUv.y > 0.875 && vMapUv.x < 0.75;
        // cards seen edge-on would be slivers
        vec3 face = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        float facing = isBark ? 1.0 : smoothstep(0.08, 0.32, abs(dot(face, normalize(vViewPosition))));
        diffuseColor.a = cutoutAlpha(tx.a * facing, vMapUv * 1024.0, 0.16);
        diffuseColor.rgb *= weatherFoliage(tx.rgb * vTreeTint, vTreeLodUp.y, tx.g * 3.0);
        foliageThin = isBark ? 0.0 : vTreeTint.g;`,
      );
      f = swap(
        f,
        '#include <normal_fragment_begin>',
        'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;',
      );
      s.fragmentShader = lightFoliage(f, 0.45);
    },
    floraUniforms,
  );
}

function makeTreeDepthMaterial(map: THREE.Texture): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide });
  worldMaterial(
    m,
    'flora-tree-depth',
    (s) => {
      const v = swap(
        s.vertexShader,
        'void main() {',
        `attribute vec4 aTint;\n${COMMON_VERTEX}\nvoid main() {`,
      );
      s.vertexShader = swap(v, '#include <project_vertex>', TREE_POSITION);
    },
    floraUniforms,
  );
  // depth only: no haze
  delete m.defines?.WORLD_FOG;
  return m;
}

const MAX_CELLS = TREE_KINDS.length * 2;

function makeImpostorMaterial(
  map: THREE.Texture,
  normals: THREE.Texture,
  meta: FloraMeta,
): THREE.MeshLambertMaterial {
  const cells = TREE_KINDS.flatMap((k) => meta.trees[k].cells.map((c) => new THREE.Vector4().fromArray(c)));
  const dims = TREE_KINDS.map((k) => new THREE.Vector3(meta.trees[k].w, meta.trees[k].y0, meta.trees[k].y1));
  const m = new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide });
  return worldMaterial(
    m,
    'flora-impostor',
    (s) => {
      let v = swap(
        s.vertexShader,
        'void main() {',
        /* glsl */ `
        attribute vec4 iPos;
        attribute vec4 iDat;
        uniform vec4 uCells[${MAX_CELLS}];
        uniform vec3 uDims[${TREE_KINDS.length}];
        varying vec2 vImpUv;
        varying vec3 vImpTint;
        varying vec4 vImpAxis; // xy = direction to the camera in x/z, z = mirror, w = lod
        ${COMMON_VERTEX}
        void main() {`,
      );
      v = swap(
        v,
        '#include <project_vertex>',
        /* glsl */ `
        int cell = int(iDat.x + 0.5);
        vec3 dim = uDims[cell / 2];
        vec4 uvr = uCells[cell];
        vec3 org = (modelMatrix * vec4(iPos.xyz, 1.0)).xyz;
        float lod = treeLod(org);
        vec2 fwd = cameraPosition.xz - org.xz;
        fwd /= max(length(fwd), 1e-3);
        float mirror = iDat.w > 127.5 ? -1.0 : 1.0;
        float y = mix(dim.y, dim.z, position.y);
        vec3 wp = org + vec3(fwd.y, 0.0, -fwd.x) * position.x * dim.x * iPos.w * (iDat.y / 127.5);
        wp.y += y * iPos.w;
        wp += treeSway(org, max(y, 0.0), iPos.w);
        vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
        gl_Position = lod >= 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mvPosition;
        vImpUv = vec2(mix(uvr.x, uvr.z, position.x * mirror + 0.5), mix(uvr.w, uvr.y, position.y));
        float t = iDat.z / 127.5 - 1.0;
        vImpTint = vec3(1.0 + 0.2 * t, 1.0 + 0.12 * t, 1.0 - 0.06 * t);
        vImpAxis = vec4(fwd, mirror, lod);`,
      );
      s.vertexShader = swap(v, '#include <worldpos_vertex>', 'vec4 worldPosition = vec4(wp, 1.0);');
      let f = swap(
        s.fragmentShader,
        'void main() {',
        /* glsl */ `
        uniform sampler2D uImpNormals;
        varying vec2 vImpUv;
        varying vec3 vImpTint;
        varying vec4 vImpAxis;
        ${COMMON_FRAGMENT}
        void main() {`,
      );
      f = swap(
        f,
        '#include <map_fragment>',
        /* glsl */ `
        if (screenDither() < vImpAxis.w) discard;
        vec4 tx = texture2D(map, vImpUv);
        diffuseColor.a = cutoutAlpha(tx.a, vImpUv * vec2(2048.0, 1024.0), 0.12);
        vec3 nt = texture2D(uImpNormals, vImpUv).xyz * 2.0 - 1.0;
        nt.x *= vImpAxis.z;
        vec3 nw = normalize(vec3(vImpAxis.y, 0.0, -vImpAxis.x) * nt.x + vec3(vImpAxis.x, 0.0, vImpAxis.y) * nt.z
          + vec3(0.0, nt.y, 0.0));
        diffuseColor.rgb *= weatherFoliage(tx.rgb * vImpTint, nw.y, tx.g * 3.0);`,
      );
      f = swap(
        f,
        '#include <normal_fragment_begin>',
        'vec3 normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz);\nvec3 nonPerturbedNormal = normal;',
      );
      s.fragmentShader = lightFoliage(f, 0.45);
    },
    {
      ...floraUniforms,
      uCells: { value: cells },
      uDims: { value: dims },
      uImpNormals: { value: normals },
    },
  );
}

function makePlantMaterial(map: THREE.Texture, meta: FloraMeta): THREE.MeshLambertMaterial {
  const metas = PLANT_KINDS.map((k): PlantMeta | undefined => meta.plants[k]);
  const uvs = metas.map((p) => new THREE.Vector4().fromArray(p?.uv ?? [0, 0, 0, 0]));
  const dims = metas.map((p) => new THREE.Vector3(p?.w ?? 0, p?.h ?? 0, p?.flex ?? 0));
  const m = new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide });
  return worldMaterial(
    m,
    'flora-plant',
    (s) => {
      let v = swap(
        s.vertexShader,
        'void main() {',
        /* glsl */ `
        attribute vec4 iPos;
        attribute vec4 iDat;
        attribute vec4 iTint;
        uniform vec4 uPlantUv[${PLANT_KINDS.length}];
        uniform vec3 uPlantDim[${PLANT_KINDS.length}];
        uniform vec2 uPlantFade;
        varying vec2 vPlantUv;
        varying vec4 vPlantTint; // a = relative height
        ${COMMON_VERTEX}
        void main() {`,
      );
      // the normal has to be known before three.js transforms it
      v = swap(
        v,
        '#include <beginnormal_vertex>',
        /* glsl */ `
        vec2 slope = (iDat.zw - 127.0) / 127.0;
        vec3 objectNormal = vec3(slope.x, sqrt(max(0.05, 1.0 - dot(slope, slope))), slope.y);`,
      );
      v = swap(
        v,
        '#include <project_vertex>',
        /* glsl */ `
        int kind = int(iDat.y + 0.5);
        vec3 dim = uPlantDim[kind];
        vec4 uvr = uPlantUv[kind];
        vec3 org = (modelMatrix * vec4(iPos.xyz, 1.0)).xyz;
        vec2 toCam = cameraPosition.xz - org.xz;
        float dist = length(toCam);
        toCam /= max(dist, 1e-3);
        float size = iPos.w * (1.0 - smoothstep(uPlantFade.x, uPlantFade.y, dist));
        float ang = iDat.x * 0.0246399;
        // turn towards the camera, the less the better the card already faces it: never edge-on, never a jump
        vec2 face = vec2(toCam.y, -toCam.x);
        vec2 own = vec2(cos(ang), sin(ang));
        vec2 right = normalize(face * 0.75 + own * dot(own, face));
        float h = dim.y * size * (1.0 - 0.6 * uSnow);
        vec3 wp = org + vec3(right.x, 0.0, right.y) * position.x * dim.x * size;
        wp.y += position.y * h - 0.02;
        wp += windSway(org, dim.z * h * 0.8 * position.y);
        vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
        gl_Position = size <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mvPosition;
        float flip = fract(iDat.x * 0.5) > 0.25 ? -1.0 : 1.0;
        vPlantUv = vec2(mix(uvr.x, uvr.z, position.x * flip + 0.5), mix(uvr.w, uvr.y, position.y));
        vPlantTint = vec4(iTint.rgb * 2.0, position.y);`,
      );
      s.vertexShader = swap(v, '#include <worldpos_vertex>', 'vec4 worldPosition = vec4(wp, 1.0);');
      let f = swap(
        s.fragmentShader,
        'void main() {',
        `varying vec2 vPlantUv;\nvarying vec4 vPlantTint;\n${COMMON_FRAGMENT}\nvoid main() {`,
      );
      f = swap(
        f,
        '#include <map_fragment>',
        /* glsl */ `
        vec4 tx = texture2D(map, vPlantUv);
        diffuseColor.a = cutoutAlpha(tx.a, vPlantUv * 1024.0, 0.3);
        float root = smoothstep(0.0, 0.55, vPlantTint.a);
        diffuseColor.rgb *= weatherFoliage(tx.rgb * vPlantTint.rgb * mix(0.62, 1.0, root), 0.3 + 0.5 * vPlantTint.a, tx.g * 2.0);
        foliageThin = root;`,
      );
      f = swap(
        f,
        '#include <normal_fragment_begin>',
        'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;',
      );
      s.fragmentShader = lightFoliage(f, 0.15);
    },
    { ...floraUniforms, uPlantUv: { value: uvs }, uPlantDim: { value: dims } },
  );
}

let cached: Promise<FloraAssets> | null = null;
let msaa = false;

/** Tell the foliage whether the canvas is multisampled: its edges are then smoothed through alpha-to-coverage. */
export function setFloraMsaa(on: boolean): void {
  if (msaa === on) return;
  msaa = on;
  void cached?.then(applyMsaa);
}
function applyMsaa(a: FloraAssets): void {
  for (const m of [a.treeMaterial, a.impostorMaterial, a.plantMaterial])
    if (m.alphaToCoverage !== msaa) {
      m.alphaToCoverage = msaa;
      m.needsUpdate = true;
    }
}

export function loadFlora(): Promise<FloraAssets> {
  cached ??= load().catch((e: unknown) => {
    cached = null;
    throw e;
  });
  return cached;
}

async function load(): Promise<FloraAssets> {
  const textures = new THREE.TextureLoader();
  const picture = async (url: string, colour: boolean) => {
    const t = await textures.loadAsync(url);
    t.flipY = false;
    t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 2;
    return t;
  };
  const [gltf, meta, leaves, impostors, impostorNormals, plants] = await Promise.all([
    new GLTFLoader().loadAsync(new URL('./assets/trees.glb', import.meta.url).href),
    fetch(new URL('./assets/flora.json', import.meta.url).href).then((r) => r.json() as Promise<FloraMeta>),
    picture(new URL('./assets/leaves.webp', import.meta.url).href, true),
    picture(new URL('./assets/tree-impostors.webp', import.meta.url).href, true),
    picture(new URL('./assets/tree-impostors-n.webp', import.meta.url).href, false),
    picture(new URL('./assets/flora.webp', import.meta.url).href, true),
  ]);
  const trees = {} as Record<TreeKind, THREE.BufferGeometry>;
  for (const kind of TREE_KINDS) {
    const node = gltf.scene.getObjectByName(kind);
    if (!(node instanceof THREE.Mesh)) throw new Error(`flora: ${kind} missing in trees.glb`);
    const g = (node as THREE.Mesh).geometry;
    // COLOR_0 = tint / 2 and flexibility; as "color" three.js would take the alpha for opacity
    g.setAttribute('aTint', g.getAttribute('color'));
    g.deleteAttribute('color');
    trees[kind] = g;
  }
  const a: FloraAssets = {
    meta,
    trees,
    leaves,
    impostors,
    impostorNormals,
    plants,
    treeMaterial: makeTreeMaterial(leaves),
    treeDepthMaterial: makeTreeDepthMaterial(leaves),
    impostorMaterial: makeImpostorMaterial(impostors, impostorNormals, meta),
    plantMaterial: makePlantMaterial(plants, meta),
  };
  applyMsaa(a);
  return a;
}

/** Near trees of one kind; fill with setTree(), then set `count`, the needsUpdate flags and the bounding sphere. */
export function createTreeLod0(
  a: FloraAssets,
  kind: TreeKind,
  capacity: number,
  shadows: boolean,
): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(a.trees[kind], a.treeMaterial, capacity);
  m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
  m.customDepthMaterial = a.treeDepthMaterial;
  m.castShadow = shadows;
  // no self-shadowing: the baked occlusion does that job, and near and far trees stay equally bright
  m.receiveShadow = false;
  m.count = 0;
  m.name = `trees-${kind}`;
  return m;
}

const tmpMatrix = new THREE.Matrix4();
const tmpQuat = new THREE.Quaternion();
const tmpPos = new THREE.Vector3();
const tmpScale = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** Writes instance i of a LOD0 mesh so that it matches the impostor of the same TreeInstance. */
export function setTree(mesh: THREE.InstancedMesh, i: number, t: TreeInstance): void {
  tmpQuat.setFromAxisAngle(UP, t.rot);
  tmpMatrix.compose(tmpPos.set(t.x, t.y, t.z), tmpQuat, tmpScale.set(t.h * t.w, t.h, t.h * t.w));
  mesh.setMatrixAt(i, tmpMatrix);
  const c = mesh.instanceColor;
  if (c) c.setXYZ(i, 1 + 0.2 * t.tint, 1 + 0.12 * t.tint, 1 - 0.06 * t.tint);
}

/** A unit quad (x -0.5…0.5, y 0…1); every mesh gets its own, so disposing one leaves the others alone. */
function quad(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3),
  );
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  g.setIndex([0, 1, 2, 1, 3, 2]);
  return g;
}

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

class Bounds {
  private readonly box = new THREE.Box3();
  add(x: number, y: number, z: number, r: number, h: number): void {
    const { min, max } = this.box;
    min.set(Math.min(min.x, x - r), Math.min(min.y, y - r * 0.2), Math.min(min.z, z - r));
    max.set(Math.max(max.x, x + r), Math.max(max.y, y + h), Math.max(max.z, z + r));
  }
  apply(g: THREE.BufferGeometry): void {
    g.boundingBox = this.box;
    g.boundingSphere = this.box.getBoundingSphere(new THREE.Sphere());
  }
}

/** All far trees of a tile in one draw call. Positions are absolute; the mesh sits at `origin`. */
export function createTreeImpostors(
  a: FloraAssets,
  trees: readonly TreeInstance[],
  origin: THREE.Vector3,
): THREE.Mesh {
  const g = quad();
  const pos = new Float32Array(trees.length * 4);
  const dat = new Uint8Array(trees.length * 4);
  const bounds = new Bounds();
  trees.forEach((t, i) => {
    const x = t.x - origin.x;
    const y = t.y - origin.y;
    const z = t.z - origin.z;
    pos.set([x, y, z, t.h], i * 4);
    const turn = (((t.rot / (Math.PI * 2)) % 1) + 1) % 1;
    const view = Math.floor(turn * 4) % 4;
    dat.set(
      [
        TREE_KINDS.indexOf(t.kind) * 2 + (view & 1),
        byte(t.w * 127.5),
        byte((t.tint + 1) * 127.5),
        view > 1 ? 255 : 0,
      ],
      i * 4,
    );
    bounds.add(x, y, z, a.meta.trees[t.kind].w * 0.5 * t.h * t.w + 1, t.h * 1.03);
  });
  g.setAttribute('iPos', new THREE.InstancedBufferAttribute(pos, 4));
  g.setAttribute('iDat', new THREE.InstancedBufferAttribute(dat, 4));
  g.instanceCount = trees.length;
  bounds.apply(g);
  const m = new THREE.Mesh(g, a.impostorMaterial);
  m.position.copy(origin);
  m.name = 'tree-impostors';
  return m;
}

/** Ground cover in one draw call, one card per plant. Positions are absolute; the mesh sits at `origin`. */
export function createPlants(
  a: FloraAssets,
  plants: readonly PlantInstance[],
  origin: THREE.Vector3,
): THREE.Mesh {
  const g = quad();
  const pos = new Float32Array(plants.length * 4);
  const dat = new Uint8Array(plants.length * 4);
  const tint = new Uint8Array(plants.length * 4);
  const bounds = new Bounds();
  plants.forEach((p, i) => {
    const x = p.x - origin.x;
    const y = p.y - origin.y;
    const z = p.z - origin.z;
    pos.set([x, y, z, p.scale], i * 4);
    const turn = (((p.rot / (Math.PI * 2)) % 1) + 1) % 1;
    dat.set(
      [
        byte(turn * 255),
        PLANT_KINDS.indexOf(p.kind),
        byte((p.nx ?? 0) * 127 + 127),
        byte((p.nz ?? 0) * 127 + 127),
      ],
      i * 4,
    );
    tint.set([byte(p.tint.r * 127.5), byte(p.tint.g * 127.5), byte(p.tint.b * 127.5), 255], i * 4);
    bounds.add(x, y, z, 0.8 * p.scale, 2.6 * p.scale);
  });
  g.setAttribute('iPos', new THREE.InstancedBufferAttribute(pos, 4));
  g.setAttribute('iDat', new THREE.InstancedBufferAttribute(dat, 4));
  g.setAttribute('iTint', new THREE.InstancedBufferAttribute(tint, 4, true));
  g.instanceCount = plants.length;
  bounds.apply(g);
  const m = new THREE.Mesh(g, a.plantMaterial);
  m.position.copy(origin);
  m.receiveShadow = true;
  m.name = 'plants';
  return m;
}
