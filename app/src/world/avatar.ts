/**
 * The cyclist: one skinned mesh for rider and bike (assets/cyclist.glb), animated by rider/pose.ts.
 * Local frame of `root`: +z forward, +y up, tyre contact on y = 0.
 *
 * Draw calls per rider: body + bike 1, spokes 1, name tag 1, blob shadow 1 (when shown). Geometry, textures and
 * shader programs are shared between all riders; a rider only owns two materials (colour, opacity) and its bones.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { worldMaterial } from './atmosphere';
import { BONES, RiderPose, type RiderMotion } from './rider/pose';

export type { RiderMotion } from './rider/pose';

const MODEL_URL = new URL('./assets/cyclist.glb', import.meta.url).href;
/** Beyond this distance (m) the light model is drawn, with some hysteresis. */
const LOD_FAR = 36;
const LOD_NEAR = 32;

type Part = 'hero' | 'lod' | 'spokes';
type Model = Record<Part, THREE.BufferGeometry>;
let model: Model | null = null;
let loading: Promise<void> | null = null;

/** The pose already comes as finished matrices in the rider's own space, which also avoids jitter far from the origin. */
class PoseSkeleton extends THREE.Skeleton {
  constructor(matrices: Float32Array) {
    super(
      BONES.map(() => new THREE.Bone()),
      BONES.map(() => new THREE.Matrix4()),
    );
    this.boneMatrices = matrices as typeof this.boneMatrices;
  }
  override update(): void {
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}

const DITHER = /* glsl */ `
  uniform float uOpacity;
  // Fading riders dissolve in a fine pattern: no sorting, no see-through insides.
  void ditherFade() {
    if (uOpacity >= 0.995) return;
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (n >= uOpacity) discard;
  }
`;

interface RiderUniforms {
  [k: string]: THREE.IUniform;
  uRiderColor: THREE.IUniform<THREE.Color>;
  uOpacity: THREE.IUniform<number>;
  uBlur: THREE.IUniform<number>;
  uFlutter: THREE.IUniform<number>;
}

function riderMaterial(u: RiderUniforms): THREE.MeshStandardMaterial {
  return worldMaterial(
    new THREE.MeshStandardMaterial({ vertexColors: true }),
    'cyclist',
    (s) => {
      s.vertexShader = s.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform float uFlutter;
          varying vec2 vSurface;
          varying vec3 vRest;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vSurface = uv;
          vRest = position;
          {
            // jersey between the arms and the hem, rippling in the airstream
            float cloth = step(0.68, uv.x) * step(uv.x, 0.76) * smoothstep(1.08, 1.2, position.y);
            float w = sin(position.y * 46.0 + position.z * 38.0 + uTime * 31.0) * sin(position.x * 41.0 + uTime * 23.0);
            transformed += normal * w * cloth * uFlutter * 0.0022;
          }`,
        );
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec2 vSurface;
          varying vec3 vRest;
          uniform vec3 uRiderColor;
          uniform float uTime;
          uniform float uFlutter;
          ${DITHER}`,
        )
        .replace(
          '#include <color_fragment>',
          `ditherFade();
          // colours are stored as square roots
          diffuseColor.rgb = vColor.rgb * vColor.rgb * mix(vec3(1.0), uRiderColor, vColor.a);
          diffuseColor.a = 1.0;`,
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurface.x;')
        .replace(
          '#include <metalnessmap_fragment>',
          'float metalnessFactor = smoothstep(0.6, 0.9, vSurface.y);',
        )
        .replace(
          '#include <normal_fragment_maps>',
          `float cloth = 1.0 - smoothstep(0.1, 0.4, vSurface.y);
          cloth *= step(0.65, vSurface.x) * step(vSurface.x, 0.81);
          if (cloth > 0.0) {
            // fabric folds across the trunk
            vec3 r = vRest;
            float fold = sin(r.y * 95.0 - r.z * 70.0 + 2.2 * sin(r.x * 24.0 + r.y * 19.0) + uTime * 26.0 * step(0.02, uFlutter))
              * (0.5 + 0.5 * sin(r.x * 31.0 + r.z * 27.0 - r.y * 9.0));
            normal = normalize(normal + (viewMatrix * vec4(0.0, 0.75, -0.65, 0.0)).xyz * fold * cloth * (0.05 + 0.09 * uFlutter));
          }`,
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          {
            // sky and ground mirrored in lacquer, lens and metal; a soft sheen on fabric and skin
            vec3 rd = reflect(-normalize(vViewPosition), normal);
            rd = normalize((vec4(rd, 0.0) * viewMatrix).xyz);
            float ndv = saturate(dot(normal, normalize(vViewPosition)));
            float gloss = smoothstep(0.1, 0.5, vSurface.y);
            float blur = 0.08 + roughnessFactor * 0.6;
            vec3 sky = mix(uHaze * 1.15, uHaze * vec3(0.42, 0.62, 0.95), smoothstep(0.0, 0.9, rd.y));
            vec3 env = mix(vec3(0.085, 0.095, 0.07), sky, smoothstep(-blur, blur, rd.y));
            float fres = pow(1.0 - ndv, 5.0);
            vec3 f0 = mix(vec3(0.045 * gloss), diffuseColor.rgb, metalnessFactor);
            vec3 spec = f0 + (1.0 - f0) * fres * (0.9 * gloss) * (1.0 - roughnessFactor);
            reflectedLight.indirectSpecular += env * spec;
            reflectedLight.indirectDiffuse += sky * diffuseColor.rgb * (1.0 - gloss) * pow(1.0 - ndv, 3.0) * 0.5;
          }`,
        );
    },
    u,
  );
}

function spokesMaterial(u: RiderUniforms): THREE.MeshLambertMaterial {
  return worldMaterial(
    new THREE.MeshLambertMaterial({
      color: 0x33363b,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    'cyclist-spokes',
    (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vSpoke;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpoke = uv;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nvarying vec2 vSpoke;\nuniform float uBlur;\n${DITHER}`,
        )
        .replace(
          '#include <color_fragment>',
          `ditherFade();
          // 20 spokes smeared over the circle cover less towards the rim
          float disc = clamp(0.013 / max(vSpoke.y, 0.02), 0.0, 0.5) + 0.05;
          diffuseColor.a = mix(1.0 - uBlur, disc * uBlur, step(0.5, vSpoke.x));
          if (diffuseColor.a < 0.004) discard;`,
        );
    },
    u,
  );
}

let blobGeometry: THREE.PlaneGeometry | null = null;
let blobTexture: THREE.CanvasTexture | null = null;
function blobShadow(): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  if (!blobGeometry || !blobTexture) {
    blobGeometry = new THREE.PlaneGeometry(1.5, 2.6).rotateX(-Math.PI / 2);
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 128;
    const g = c.getContext('2d')!;
    const img = g.createImageData(64, 128);
    for (let y = 0; y < 128; y++)
      for (let x = 0; x < 64; x++) {
        const u = (x - 31.5) / 32;
        const v = (y - 63.5) / 64;
        const body = Math.exp(-((u / 0.32) ** 2) - (v / 0.5) ** 2);
        // darker streak where the tyres touch the road
        const line = Math.exp(-((u / 0.1) ** 2)) * Math.exp(-((v / 0.42) ** 4));
        const edge = Math.max(0, 1 - Math.max(Math.abs(u), Math.abs(v)) ** 6);
        img.data[(y * 64 + x) * 4 + 3] = 255 * Math.min(1, 0.5 * body + 0.35 * line) * edge;
      }
    g.putImageData(img, 0, 0);
    blobTexture = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(
    blobGeometry,
    new THREE.MeshBasicMaterial({
      map: blobTexture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  m.position.y = 0.012;
  m.renderOrder = 1;
  return m;
}

/** Rounded pill with the rider's colour as a dot, drawn at twice the size it is usually seen. */
function nameTag(name: string, color: THREE.Color): THREE.Sprite {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = '600 44px Barlow, system-ui, sans-serif';
  const H = 84;
  g.font = font;
  const maxText = 460;
  const text = Math.min(maxText, Math.ceil(g.measureText(name).width));
  c.width = text + 104;
  c.height = H;
  g.font = font;
  g.fillStyle = 'rgba(16, 20, 26, 0.74)';
  g.beginPath();
  g.roundRect(4, 8, c.width - 8, H - 16, (H - 16) / 2);
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  g.stroke();
  g.fillStyle = `#${color.getHexString()}`;
  g.beginPath();
  g.arc(42, H / 2, 13, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.fillText(name, 68, H / 2 + 3, maxText);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({ map, depthTest: false, transparent: true, toneMapped: false, fog: false }),
  );
  s.scale.set((0.3 * c.width) / H, 0.3, 1);
  s.position.set(0, 2.02, 0);
  s.renderOrder = 10;
  return s;
}

const boundingSphere = () => new THREE.Sphere(new THREE.Vector3(0, 0.85, 0), 1.25);
let count = 0;

export class Avatar {
  static preload(): Promise<void> {
    loading ??= new GLTFLoader()
      .loadAsync(MODEL_URL)
      .then((gltf) => {
        const get = (name: Part) => {
          const m = gltf.scene.getObjectByName(name);
          if (!(m instanceof THREE.Mesh)) throw new Error(`cyclist.glb: mesh "${name}" is missing`);
          return m.geometry as THREE.BufferGeometry;
        };
        model = { hero: get('hero'), lod: get('lod'), spokes: get('spokes') };
      })
      .catch((e: unknown) => {
        console.warn('Rider model could not be loaded', e);
        loading = null;
      });
    return loading;
  }

  readonly root = new THREE.Group();
  /** Soft contact shadow for quality levels without shadow maps. */
  readonly blob = blobShadow();
  readonly pose: RiderPose;
  opacity = 1;

  private readonly pitch = new THREE.Group();
  private readonly tilt = new THREE.Group();
  private readonly color: THREE.Color;
  private readonly uniforms: RiderUniforms;
  private readonly body: THREE.MeshStandardMaterial;
  private readonly spokes: THREE.MeshLambertMaterial;
  private readonly skeleton: PoseSkeleton;
  private meshes: Record<Part, THREE.SkinnedMesh> | null = null;
  private tag: THREE.Sprite | null = null;
  private far = false;
  private disposed = false;

  /** `shadows`: the world draws shadow maps; without them the rider gets the blob. */
  constructor(
    color: string,
    name?: string,
    private readonly shadows = true,
  ) {
    this.color = new THREE.Color(/^#[0-9a-f]{3,8}$/i.test(color) ? color.slice(0, 7) : '#e63946');
    this.uniforms = {
      uRiderColor: { value: this.color },
      uOpacity: { value: 1 },
      uBlur: { value: 0 },
      uFlutter: { value: 0 },
    };
    this.body = riderMaterial(this.uniforms);
    this.spokes = spokesMaterial(this.uniforms);
    this.pose = new RiderPose((count++ * 0.618) % 1);
    this.skeleton = new PoseSkeleton(this.pose.matrices);
    this.blob.visible = !shadows;
    this.pitch.add(this.tilt, this.blob);
    this.root.add(this.pitch);
    if (name) this.setName(name);
    if (model) this.fill();
    else
      void Avatar.preload().then(() => {
        if (model && !this.disposed) this.fill();
      });
  }

  private fill(): void {
    if (!model || this.meshes) return;
    const make = (part: Part, m: THREE.Material) => {
      const mesh = new THREE.SkinnedMesh(model![part], m);
      mesh.bindMode = THREE.DetachedBindMode;
      mesh.bind(this.skeleton, new THREE.Matrix4());
      mesh.boundingSphere = boundingSphere();
      mesh.castShadow = mesh.receiveShadow = this.shadows && part !== 'spokes';
      this.tilt.add(mesh);
      return mesh;
    };
    this.meshes = {
      hero: make('hero', this.body),
      lod: make('lod', this.body),
      spokes: make('spokes', this.spokes),
    };
    this.meshes.spokes.renderOrder = 2;
    this.showLod();
  }

  private showLod(): void {
    if (!this.meshes) return;
    this.meshes.hero.visible = !this.far;
    this.meshes.lod.visible = this.far;
  }

  setName(name: string): void {
    this.removeTag();
    if (!name) return;
    this.tag = nameTag(name, this.color);
    this.tag.material.opacity = this.opacity;
    this.root.add(this.tag);
  }

  private removeTag(): void {
    if (!this.tag) return;
    this.tag.removeFromParent();
    this.tag.material.map?.dispose();
    this.tag.material.dispose();
    this.tag = null;
  }

  setOpacity(o: number): void {
    if (Math.abs(o - this.opacity) < 0.01 && o !== 1) return;
    this.opacity = o;
    this.uniforms.uOpacity.value = o;
    this.blob.material.opacity = o;
    if (this.tag) this.tag.material.opacity = o;
    this.root.visible = o > 0.02;
  }

  /** Distance to the camera in metres. */
  setLod(distance: number): void {
    const far = distance > (this.far ? LOD_NEAR : LOD_FAR);
    if (far === this.far) return;
    this.far = far;
    this.showLod();
  }

  /** Slope of the road, + = uphill. */
  setPitch(rad: number): void {
    this.pitch.rotation.x = -rad;
  }

  update(dt: number, m: RiderMotion): void {
    this.pose.update(dt, m);
    this.tilt.rotation.z = this.pose.lean;
    this.uniforms.uBlur.value = this.pose.spokeBlur;
    this.uniforms.uFlutter.value = this.pose.flutter;
    if (this.blob.visible) {
      // under the centre of gravity, which leaves the contact line when the rider leans
      this.blob.position.x = -this.pose.lean * 0.35;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.root.removeFromParent();
    this.removeTag();
    this.body.dispose();
    this.spokes.dispose();
    this.skeleton.dispose();
    this.blob.material.dispose();
  }
}
