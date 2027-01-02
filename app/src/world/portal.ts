/**
 * The portal of a one-way route (RouteMeta.portal): a glowing ring over the road with a slowly turning vortex in it
 * at the finish, and the same ring, open, at the start where riders come out again. Driven by the shared shader time.
 */
import * as THREE from 'three';
import { worldUniforms } from './atmosphere';
import { ROAD_HALF } from './terrain/sampler';

/** Radius of the ring: the whole road fits through, the lowest part is under the asphalt. */
export const PORTAL_R = ROAD_HALF + 1;
const CENTRE_Y = PORTAL_R * 0.72;

const VERTEX = /* glsl */ `
  varying vec2 vP;
  varying float vFog;
  void main() {
    vP = position.xy;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vFog = 1.0 - smoothstep(260.0, 420.0, length(mv.xyz));
    gl_Position = projectionMatrix * mv;
  }`;

/** Glow colours: deep blue in the middle, glacier blue, almost white at the rim. */
const COLOURS = /* glsl */ `
  const vec3 DEEP = vec3(0.012, 0.045, 0.16);
  const vec3 ICE = vec3(0.07, 0.42, 0.85);
  const vec3 RIM = vec3(0.75, 0.95, 1.0);`;

let ring: THREE.ShaderMaterial | null = null;
let vortex: THREE.ShaderMaterial | null = null;

function material(fragment: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: worldUniforms.uTime },
    vertexShader: VERTEX,
    fragmentShader: /* glsl */ `
      varying vec2 vP;
      varying float vFog;
      uniform float uTime;
      ${COLOURS}
      ${fragment}`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function ringMaterial(): THREE.ShaderMaterial {
  ring ??= material(/* glsl */ `
    void main() {
      float a = atan(vP.y, vP.x);
      float pulse = 0.82 + 0.18 * sin(a * 3.0 - uTime * 2.0) * sin(a * 5.0 + uTime * 1.3);
      gl_FragColor = vec4(mix(ICE, RIM, 0.75) * pulse, vFog);
      #include <colorspace_fragment>
    }`);
  return ring;
}

function vortexMaterial(): THREE.ShaderMaterial {
  vortex ??= material(/* glsl */ `
    void main() {
      float r = length(vP) / ${PORTAL_R.toFixed(2)};
      float a = atan(vP.y, vP.x);
      // arms wind tighter towards the middle and run inwards
      float w = a * 3.0 + 7.0 * log(r + 0.12) + uTime * 1.5;
      float arms = 0.5 + 0.5 * sin(w + 0.8 * sin(a * 2.0 - uTime * 0.7));
      float fine = 0.5 + 0.5 * sin(w * 2.0 - uTime * 2.3 + r * 9.0);
      float glow = arms * arms * (0.35 + 0.65 * fine) * smoothstep(0.02, 0.5, r);
      vec3 c = mix(DEEP, ICE, glow);
      c = mix(c, RIM, pow(smoothstep(0.55, 1.0, r), 3.0) * 0.75 + 0.3 * pow(glow, 4.0));
      gl_FragColor = vec4(c, 0.93 * vFog);
      #include <colorspace_fragment>
    }`);
  return vortex;
}

/** `open`: the ring alone (where riders come out), otherwise with the vortex. */
export function portalGate(open = false): THREE.Mesh {
  const g = new THREE.TorusGeometry(PORTAL_R, 0.16, 12, 72);
  const mesh = new THREE.Mesh(g, ringMaterial());
  let disc: THREE.CircleGeometry | null = null;
  if (!open) {
    disc = new THREE.CircleGeometry(PORTAL_R, 72);
    mesh.add(new THREE.Mesh(disc, vortexMaterial()));
  }
  // the shaders measure from the centre of the ring, so the mesh is raised instead of its geometry
  mesh.userData.lift = CENTRE_Y;
  mesh.userData.dispose = () => {
    g.dispose();
    disc?.dispose();
  };
  return mesh;
}
