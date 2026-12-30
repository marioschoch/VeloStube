/** Sky dome: a photographed sky (strip texture), sun disc with glow, and the haze band the landscape fades into. */
import * as THREE from 'three';
import { SKY_GLSL, worldUniforms } from './atmosphere';

export class Sky {
  readonly mesh: THREE.Mesh;
  /** Low ground fog hides the sky too: 0 none … 1 whiteout at the horizon. */
  readonly uniforms = { uVeil: { value: 0 }, uSunDisc: { value: 1 } };

  constructor() {
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...worldUniforms, ...this.uniforms },
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${SKY_GLSL}
        varying vec3 vDir;
        uniform vec3 uHaze;
        uniform vec3 uHazeSun;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uVeil;
        uniform float uSunDisc;
        void main() {
          vec3 dir = normalize(vDir);
          float s = max(dot(dir, uSunDir), 0.0);
          vec3 c = skyRadiance(dir);
          c += uSunColor * uSunDisc * (smoothstep(0.99985, 0.99994, s) * 14.0 + pow(s, 900.0) * 1.2 + pow(s, 60.0) * 0.12);
          vec3 haze = mix(uHaze, uHazeSun, s * s * s * 0.85);
          float up = max(dir.y, 0.0);
          float band = exp(-up * 16.0) * 0.92;
          band = max(band, uVeil * exp(-up * 2.2));
          c = mix(c, haze, band);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          // dither: the gradient is wider than 8 bits
          float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          gl_FragColor.rgb += (n - 0.5) / 255.0;
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(10, 3), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
