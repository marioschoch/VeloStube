/** Rain and snow: streaks and flakes in a box that travels with the camera, moved entirely on the graphics card. */
import * as THREE from 'three';
import { worldUniforms } from './atmosphere';
import { rng } from './rng';

const BOX = new THREE.Vector3(26, 15, 26);

export class Precipitation {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = {
    ...worldUniforms,
    uRain: { value: 0 },
    uFlakes: { value: 0 },
    /** Camera velocity: drops slant towards a moving rider. */
    uVel: { value: new THREE.Vector3() },
    /** Travelled wind drift, integrated so that gusts never make the drops jump. */
    uDrift: { value: new THREE.Vector3() },
  };

  constructor(private readonly count: number) {
    const R = rng(4711);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = R();
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
    g.instanceCount = count;
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        uniform float uRain;
        uniform float uFlakes;
        uniform vec3 uVel;
        uniform vec3 uDrift;
        uniform float uTime;
        varying vec2 vQ;
        varying float vA;
        void main() {
          float snow = step(0.001, uFlakes);
          vec3 box = vec3(${BOX.x.toFixed(1)}, ${BOX.y.toFixed(1)}, ${BOX.z.toFixed(1)});
          vec3 p = seed.xyz * box + uDrift * mix(1.0, 0.8 + 0.4 * seed.w, snow);
          p.xz += snow * 0.35 * vec2(sin(uTime * (0.8 + seed.w) + seed.x * 40.0), cos(uTime * (0.7 + seed.y) + seed.z * 40.0));
          p = mod(p - cameraPosition + box * 0.5, box) - box * 0.5;
          vec3 fall = mix(uVel, vec3(0.0, -1.0, 0.0), snow);
          vec3 axis = normalize(fall);
          vec3 side = normalize(cross(axis, normalize(p + vec3(0.0, 0.0, 1e-4))));
          float len = mix(0.42 + 0.35 * seed.w, 0.05 + 0.035 * seed.w, snow);
          float wid = mix(0.0045 + 0.0012 * length(p), (0.05 + 0.035 * seed.w) * 0.5, snow);
          vec3 q = p + side * position.x * wid + axis * position.y * len;
          vQ = vec2(position.x, position.y * 2.0 - 1.0);
          float dist = length(p);
          vA = smoothstep(0.7, 2.0, dist) * smoothstep(13.0, 8.0, dist);
          vA *= step(fract(seed.w * 7.31), max(uRain, uFlakes));
          gl_Position = vA > 0.001 ? projectionMatrix * vec4(mat3(viewMatrix) * q, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uHaze;
        uniform float uFlakes;
        varying vec2 vQ;
        varying float vA;
        void main() {
          float a = uFlakes > 0.001 ? smoothstep(1.0, 0.2, length(vQ)) * 0.9 : (1.0 - vQ.x * vQ.x) * (1.0 - vQ.y * vQ.y) * 0.42;
          gl_FragColor = vec4(uHaze * (uFlakes > 0.001 ? 1.7 : 1.35) + 0.06, a * vA);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 50;
  }

  update(dt: number, rain: number, snow: number, velocity: THREE.Vector3): void {
    const u = this.uniforms;
    u.uRain.value = snow > 0.001 ? 0 : rain;
    u.uFlakes.value = snow;
    this.mesh.visible = this.count > 0 && (rain > 0.01 || snow > 0.01);
    if (!this.mesh.visible) return;
    const w = worldUniforms.uWind.value;
    const speed = snow > 0.001 ? 1.3 : 10.5;
    const blow = snow > 0.001 ? 4 : 5;
    const d = u.uDrift.value;
    d.x = (d.x + w.x * w.z * blow * dt) % (BOX.x * 1000);
    d.z = (d.z + w.y * w.z * blow * dt) % (BOX.z * 1000);
    d.y = (d.y - speed * dt) % (BOX.y * 1000);
    // direction of the streak as the moving camera sees it
    u.uVel.value.set(w.x * w.z * blow - velocity.x * 0.5, -speed, w.y * w.z * blow - velocity.z * 0.5);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
