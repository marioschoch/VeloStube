/**
 * Horizon: everything beyond the detailed terrain (≈ 12–170 km). In Switzerland it is the real relief of the whole
 * country (swisstopo DHM25/200 m), so the Alps stand where they stand; elsewhere it is generated from noise.
 * One polar mesh around the rider, drawn first and without depth: far rings first, near rings over them.
 */
import * as THREE from 'three';
import { worldMaterial } from './atmosphere';
import { fbm } from './rng';
import { textureUniforms } from './textures';

const URL_CH = new URL('./assets/relief-ch.bin', import.meta.url).href;
const R0 = 9_000;
const R1 = 170_000;
/** Rebuild around the rider after they moved this far. */
const MOVE_M = 5_000;
/** The mesh is shrunk around the camera to stay inside the far plane; perspective does not notice. */
const SHRINK = 0.2;
/** Earth curvature minus refraction. */
const DROP = 0.87 / (2 * 6_371_000);

export interface ReliefSource {
  height(e: number, n: number): number;
}

export class SwissRelief implements ReliefSource {
  constructor(
    readonly h: Int16Array,
    readonly spec: { e0: number; n0: number; cell: number; cols: number; rows: number; step: number },
  ) {}

  static parse(buf: ArrayBuffer): SwissRelief {
    const hl = new DataView(buf).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))) as SwissRelief['spec'] & {
      format: string;
      escapes: number;
    };
    if (head.format !== 'velostube-relief') throw new Error('unknown relief format');
    const esc = new Int16Array(buf, 4 + hl, head.escapes);
    const d = new Int8Array(buf, 4 + hl + head.escapes * 2);
    const { cols, rows } = head;
    const q = new Int16Array(cols * rows);
    let x = 0;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const k = r * cols + c;
        const pred =
          r > 0 && c > 0
            ? q[k - 1]! + q[k - cols]! - q[k - cols - 1]!
            : c > 0
              ? q[k - 1]!
              : r > 0
                ? q[k - cols]!
                : 0;
        const v = d[k]!;
        q[k] = pred + (v === -128 ? esc[x++]! : v);
      }
    return new SwissRelief(q, head);
  }

  /** Bilinear height (m); hills from noise outside the model. */
  height(e: number, n: number): number {
    const s = this.spec;
    const x = (e - s.e0) / s.cell;
    const y = (s.n0 - n) / s.cell;
    const i = Math.floor(x);
    const j = Math.floor(y);
    if (i >= 0 && j >= 0 && i < s.cols - 1 && j < s.rows - 1) {
      const k = j * s.cols + i;
      const a = this.h[k]!;
      const b = this.h[k + 1]!;
      const c = this.h[k + s.cols]!;
      const d = this.h[k + s.cols + 1]!;
      if (a && b && c && d) {
        const fx = x - i;
        const fy = y - j;
        return (a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy) * s.step;
      }
    }
    return 250 + 700 * fbm(e / 14_000, n / 14_000, 7);
  }

  contains(e: number, n: number): boolean {
    const s = this.spec;
    const i = Math.round((e - s.e0) / s.cell);
    const j = Math.round((s.n0 - n) / s.cell);
    return i >= 0 && j >= 0 && i < s.cols && j < s.rows && this.h[j * s.cols + i]! > 0;
  }
}

/** Generated ranges for routes elsewhere: hills all around, a high range on one side. */
export class NoiseRelief implements ReliefSource {
  private readonly dir: number;
  constructor(
    private readonly seed: number,
    private readonly baseM: number,
    private readonly e0: number,
    private readonly n0: number,
  ) {
    this.dir = ((seed % 628) / 100) * 1;
  }
  height(e: number, n: number): number {
    const de = e - this.e0;
    const dn = n - this.n0;
    const r = Math.hypot(de, dn);
    const facing = Math.max(0, Math.cos(Math.atan2(dn, de) - this.dir)) ** 1.2;
    const ridge = 1 - Math.abs(2 * fbm(e / 11_000, n / 11_000, this.seed) - 1);
    const rough = fbm(e / 2_600, n / 2_600, this.seed + 1);
    const range = Math.min(1, Math.max(0, (r - 14_000) / 30_000));
    return this.baseM + 420 * rough + 380 * ridge + range * facing * (3400 * ridge ** 2.2 + 500 * rough);
  }
}

let swiss: Promise<SwissRelief> | null = null;

export function loadSwissRelief(): Promise<SwissRelief> {
  swiss ??= (async () => {
    const res = await fetch(URL_CH);
    if (!res.ok || !res.body) throw new Error(`relief HTTP ${res.status}`);
    const stream = res.body.pipeThrough(new DecompressionStream('deflate-raw'));
    return SwissRelief.parse(await new Response(stream).arrayBuffer());
  })();
  swiss.catch(() => (swiss = null));
  return swiss;
}

const HORIZON_VERTEX = /* glsl */ `
  // shrink around the camera; the haze still gets the true distance
  vec4 mvPosition = vec4(mat3(viewMatrix) * ((modelMatrix * vec4(transformed, 1.0)).xyz - cameraPosition), 1.0);
  gl_Position = projectionMatrix * vec4(mvPosition.xyz * ${SHRINK.toFixed(2)}, 1.0);
`;

export class Horizon {
  readonly mesh: THREE.Mesh;
  private source: ReliefSource | null = null;
  private center: { e: number; n: number } | null = null;
  private job: Generator<void, void> | null = null;
  private readonly az: number;
  private readonly rings: number;
  private disposed = false;

  constructor(
    private readonly originE: number,
    private readonly originN: number,
    detail: 'low' | 'high',
  ) {
    this.az = detail === 'low' ? 512 : 768;
    this.rings = detail === 'low' ? 40 : 56;
    const mat = worldMaterial(
      new THREE.MeshLambertMaterial({ depthTest: false, depthWrite: false }),
      'horizon',
      (s) => {
        s.vertexShader = s.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vP;\nvarying float vUp;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position; vUp = normal.y;')
          .replace('#include <project_vertex>', HORIZON_VERTEX);
        s.fragmentShader = s.fragmentShader
          .replace(
            '#include <common>',
            '#include <common>\nvarying vec3 vP;\nvarying float vUp;\nuniform sampler2D tNoise;\nuniform float uSnow;',
          )
          .replace(
            '#include <color_fragment>',
            /* glsl */ `
            vec4 nz = texture2D(tNoise, vP.xz * 0.00016);
            vec4 ny = texture2D(tNoise, vP.xz * 0.0011 + vP.y * 0.0007);
            float alt = vP.y + dot(vFogRay.xz, vFogRay.xz) * ${DROP.toExponential(4)};
            float a = alt + (nz.r - 0.5) * 500.0 + (ny.r - 0.5) * 350.0;
            vec3 c = mix(vec3(0.075, 0.115, 0.040), vec3(0.022, 0.042, 0.018), smoothstep(0.4, 0.6, nz.g));
            c *= 0.72 + 0.56 * ny.b + 0.35 * (ny.r - 0.5);
            c = mix(c, vec3(0.130, 0.140, 0.062), smoothstep(1500.0, 1900.0, a));
            c = mix(c, vec3(0.215, 0.205, 0.190), max(smoothstep(2050.0, 2400.0, a), smoothstep(0.80, 0.62, vUp + 0.16 * (1.0 - smoothstep(1200.0, 1900.0, alt)))));
            float snow = smoothstep(2450.0, 2950.0, a) * smoothstep(0.42, 0.72, vUp + (ny.g - 0.5) * 0.25);
            c = mix(c, vec3(0.86, 0.89, 0.94), max(snow, uSnow * smoothstep(0.4, 0.8, vUp)));
            diffuseColor.rgb = c;`,
          )
          .replace(
            'gl_FragColor.rgb = applyWorldFog(gl_FragColor.rgb);',
            /* glsl */ `
            float far = length(vFogRay);
            // clear mountain air: haze thins with height and builds up slower than near the ground
            float eff = min(far, 10000.0) + max(far - 10000.0, 0.0) * 0.17;
            float haze = 1.0 - exp(-eff * uHazeDensity * mix(1.25, 0.6, smoothstep(400.0, 3200.0, vP.y)));
            haze = max(haze, 1.0 - exp(-far * uMist.x));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, worldHazeColor(normalize(vFogRay)), haze);`,
          );
      },
      textureUniforms,
    );
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = -90;
  }

  setSource(s: ReliefSource): void {
    this.source = s;
    this.center = null;
  }

  /** Build or refresh the panorama a little per call. (e, n) = rider in LV95. */
  update(e: number, n: number, deadline: number): void {
    if (!this.source) return;
    if (!this.job && (!this.center || Math.hypot(e - this.center.e, n - this.center.n) > MOVE_M)) {
      this.center = { e, n };
      this.job = this.build(this.source, e, n);
    }
    while (this.job && performance.now() < deadline) if (this.job.next().done) this.job = null;
  }

  private *build(src: ReliefSource, ce: number, cn: number): Generator<void, void> {
    const A = this.az;
    const N = this.rings;
    const V = A * (N + 1);
    const pos = new Float32Array(V * 3);
    const nor = new Float32Array(V * 3);
    const radius = (k: number) => R0 * (R1 / R0) ** (k / N);
    for (let k = 0; k <= N; k++) {
      const r = radius(k);
      const h = Math.max(150, (r / A) * 4);
      for (let i = 0; i < A; i++) {
        const a = (i / A) * Math.PI * 2;
        const e = ce + Math.cos(a) * r;
        const n = cn - Math.sin(a) * r;
        const y = src.height(e, n);
        const v = (k * A + i) * 3;
        pos[v] = e - this.originE;
        // keep it under the detailed terrain where both exist
        pos[v + 1] = y - r * r * DROP - (r < 17_000 ? 40 : 0);
        pos[v + 2] = -(n - this.originN);
        const dx = src.height(e + h, n) - src.height(e - h, n);
        const dz = src.height(e, n - h) - src.height(e, n + h);
        const len = Math.hypot(dx, 2 * h, dz);
        nor[v] = -dx / len;
        nor[v + 1] = (2 * h) / len;
        nor[v + 2] = -dz / len;
      }
      yield;
    }
    const idx = new Uint32Array(A * N * 6);
    let q = 0;
    for (let k = N - 1; k >= 0; k--)
      for (let i = 0; i < A; i++) {
        const j = (i + 1) % A;
        const a = k * A + i;
        const b = k * A + j;
        const c = a + A;
        const d = b + A;
        idx.set([a, b, c, b, d, c], q);
        q += 6;
      }
    if (this.disposed) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    this.mesh.visible = true;
  }

  dispose(): void {
    this.disposed = true;
    this.job = null;
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
