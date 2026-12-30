/**
 * Ground shader for near tiles, the far landscape and the road verge: meadows, crops, forest floor, gardens, rock,
 * snow and lakes from per-vertex surface weights plus tiling detail textures.
 *
 * Attributes (normalised bytes): `surf` = forest, settlement, rock, water; `aux` = arable, near a road, tree canopy
 * (far meshes stand in for the forest itself).
 */
import * as THREE from 'three';
import { SKY_GLSL, worldMaterial } from '../atmosphere';
import { FIELDS_GLSL } from '../fields';
import { textureUniforms } from '../textures';

/** `groundAlbedo()` and its helpers; needs FIELDS_GLSL. */
export const GROUND_GLSL = /* glsl */ `
  uniform sampler2D tGround;
  uniform sampler2D tNoise;
  uniform float uWet;
  uniform float uSnow;

  vec3 meadowTone(float n, float n2) {
    vec3 c = mix(vec3(0.075, 0.150, 0.026), vec3(0.135, 0.205, 0.045), n);
    return mix(c, vec3(0.175, 0.200, 0.065), smoothstep(0.62, 0.95, n2) * 0.55);
  }

  vec3 cropTone(Parcel f, vec3 meadow, vec4 dA, float n2) {
    float row = f.across * 6.2831853;
    float fw = fwidth(f.across);
    vec3 c = meadow * (0.88 + 0.28 * f.rnd);
    if (f.crop == 1) {
      // freshly mown: broad light/dark swathes
      c = mix(vec3(0.150, 0.215, 0.052), vec3(0.205, 0.255, 0.085), f.rnd);
      c *= 1.0 + 0.13 * sin(row / 7.0) * (1.0 - smoothstep(1.5, 4.0, fw));
    } else if (f.crop == 2) {
      float dots = smoothstep(0.60, 0.74, dA.a) * smoothstep(0.35, 0.7, n2);
      vec3 bloom = f.rnd < 0.4 ? vec3(0.62, 0.50, 0.03) : f.rnd < 0.75 ? vec3(0.62, 0.62, 0.56) : vec3(0.36, 0.20, 0.42);
      c = mix(c * 1.04, bloom, dots * 0.6);
    } else if (f.crop == 3) {
      c = mix(c, vec3(0.150, 0.185, 0.055), 0.6);
    } else if (f.crop == 4) {
      c = mix(vec3(0.40, 0.285, 0.105), vec3(0.47, 0.35, 0.15), f.rnd) * (0.9 + 0.25 * n2);
      c *= 1.0 + 0.10 * sin(row / 0.5) * (1.0 - smoothstep(0.1, 0.25, fw));
    } else if (f.crop == 5) {
      c = vec3(0.56, 0.47, 0.025) * (0.85 + 0.3 * n2);
    } else if (f.crop == 6) {
      c = mix(vec3(0.055, 0.125, 0.022), vec3(0.075, 0.150, 0.028), f.rnd);
      c *= 1.0 + 0.30 * sin(row / 0.75) * (1.0 - smoothstep(0.12, 0.35, fw));
    } else if (f.crop == 7) {
      c = mix(vec3(0.185, 0.255, 0.070), vec3(0.30, 0.29, 0.105), f.rnd);
      c *= 1.0 + 0.10 * sin(row / 0.5) * (1.0 - smoothstep(0.1, 0.25, fw));
    } else if (f.crop == 8) {
      c = mix(vec3(0.125, 0.082, 0.052), vec3(0.175, 0.125, 0.085), f.rnd);
      c *= 1.0 + 0.32 * sin(row / 0.45) * (1.0 - smoothstep(0.08, 0.22, fw));
    }
    // tram lines through the tall crops
    if (f.crop >= 4 && f.crop <= 7) {
      float t = abs(mod(f.across, 18.0) - 9.0);
      float lines = smoothstep(0.28, 0.12, abs(t - 0.9)) * (1.0 - smoothstep(0.15, 0.6, fw));
      c = mix(c, vec3(0.12, 0.10, 0.055), lines * 0.75);
    }
    float edge = smoothstep(0.6, 1.6 + fw * 1.5, f.edge);
    return mix(meadow * 0.85, c, edge);
  }

  /** p = route coordinates, up = world normal y, alt = altitude (m). */
  vec3 groundAlbedo(highp vec2 p, vec4 surf, vec3 aux, float up, float alt) {
    vec4 dA = texture2D(tGround, p * 0.30);
    vec4 dB = texture2D(tGround, p.yx * 0.041 + 0.37);
    vec4 nA = texture2D(tNoise, p * 0.0023);
    vec4 nB = texture2D(tNoise, p.yx * 0.019);
    float forest = surf.x, town = surf.y, rock = surf.z;

    float g = (dA.r - 0.5) * 1.5 + (dB.r - 0.5) * 0.9;
    vec3 meadow = meadowTone(nA.r, nB.r);
    float alpine = smoothstep(1050.0, 1700.0, alt);
    meadow = mix(meadow, vec3(0.170, 0.175, 0.062), alpine * 0.65);
    Parcel f = parcelAt(p, aux.x > 0.5);
    vec3 c = mix(cropTone(f, meadow, dA, nB.r), meadow, max(aux.y, alpine * 0.8));
    // dark gaps between blades are cool, sunlit tips warm
    c *= 1.0 + g * vec3(1.05, 1.0, 0.8);

    // leaf litter with moss, wood sorrel and young grass between
    vec3 floorC = mix(vec3(0.118, 0.088, 0.052), vec3(0.072, 0.108, 0.030), smoothstep(0.32, 0.56, nB.g + (dB.r - 0.5) * 0.5));
    floorC *= 1.0 + (dA.g - 0.5) * 1.3;
    // tree tops from afar: crowns, stands of different age, and lighter broadleaf patches
    vec4 nC = texture2D(tNoise, p * 0.0071);
    vec3 canopy = mix(vec3(0.019, 0.041, 0.017), vec3(0.058, 0.096, 0.026), smoothstep(0.35, 0.7, nA.g * 0.55 + nC.r * 0.45));
    canopy *= 1.0 + (dB.g - 0.5) * 2.2 + (nB.g - 0.5) * 1.5 + (nC.g - 0.5) * 0.9;
    c = mix(c, mix(floorC, canopy, aux.z), smoothstep(0.25, 0.65, forest + (nB.g - 0.5) * 0.3));

    vec3 lawn = mix(vec3(0.092, 0.145, 0.036), vec3(0.132, 0.178, 0.052), nB.r) * (1.0 + g);
    vec3 paved = vec3(0.235, 0.225, 0.205) * (1.0 + (dA.a - 0.5) * 0.9);
    // built-up land is cut into plots with straight borders: lawns, vegetable beds, gravel yards
    vec2 q = vec2(p.x * 0.91 + p.y * 0.415, -p.x * 0.415 + p.y * 0.91) / vec2(17.0, 23.0);
    q.x += fract(floor(q.y) * 0.37) * 1.0;
    vec2 qi = floor(q);
    vec2 qf = abs(fract(q) - 0.5) * vec2(17.0, 23.0);
    float qr = fract(sin(dot(mod(qi, 289.0), vec2(12.9898, 78.233))) * 43758.5453);
    float inset = min(8.5 - qf.x, 11.5 - qf.y);
    float qe = smoothstep(0.35, 0.55 + fwidth(inset), inset);
    vec3 plot = lawn * (0.82 + 0.36 * fract(qr * 7.0));
    vec3 bed = mix(vec3(0.115, 0.078, 0.050), vec3(0.07, 0.14, 0.03), smoothstep(0.45, 0.55, 0.5 + 0.5 * sin(q.x * 107.0)));
    if (qr < 0.16) plot = paved;
    else if (qr < 0.22) plot = mix(plot, bed * (1.0 + g * 0.6), smoothstep(3.6, 3.4, max(qf.x, qf.y)));
    // a clipped hedge or a path between neighbours
    plot = mix(mix(vec3(0.035, 0.075, 0.018), paved * 0.9, step(0.5, fract(qi.y * 0.5 + qi.x * 0.25))), plot, qe);
    c = mix(c, plot, smoothstep(0.3, 0.6, town));

    // below the tree line only real cliffs are bare
    float cliff = mix(0.17, 0.0, smoothstep(1200.0, 1900.0, alt));
    float steep = smoothstep(0.80 - cliff, 0.62 - cliff, up + (dB.b - 0.5) * 0.16);
    float high = smoothstep(2150.0, 2500.0, alt + (nB.r - 0.5) * 300.0);
    vec3 stone = mix(vec3(0.270, 0.255, 0.225), vec3(0.340, 0.330, 0.305), nB.r);
    stone *= 1.0 + (dB.b - 0.5) * 1.7 + (dA.b - 0.5) * 0.9;
    float bare = max(max(smoothstep(0.3, 0.6, rock), steep), high) * (1.0 - smoothstep(0.2, 0.6, forest) * aux.z * 0.95);
    c = mix(c, stone, bare);

    c *= 1.0 - uWet * 0.22;
    float lying = smoothstep(2600.0, 2900.0, alt + (nB.r - 0.5) * 350.0);
    float snow = max(uSnow, lying) * smoothstep(0.45, 0.8, up + (dB.r - 0.5) * 0.3);
    // grass tips and furrows still poke through fresh snow
    snow *= smoothstep(0.0, 0.35, max(uSnow, lying) + (dA.r - 0.5) * 0.7 - 0.25 + lying);
    return mix(c, vec3(0.80, 0.83, 0.88), clamp(snow, 0.0, 1.0));
  }
`;

const WATER_GLSL = /* glsl */ `
  uniform float uTime;
  uniform vec3 uWind;
  uniform vec3 uSunColor;
  vec3 waterRadiance(highp vec2 p, vec3 view, float shore, vec3 lit) {
    float dist = length(vFogRay);
    float calm = exp(-dist * 0.0016);
    vec2 w = uWind.xy * uTime;
    vec2 n = texture2D(tNoise, p * 0.021 + w * 0.011).ba + texture2D(tNoise, p.yx * 0.057 - w.yx * 0.017).ba - 1.0;
    n += (texture2D(tNoise, p * 0.0037 + w * 0.0021).ba - 0.5) * 0.7;
    n *= (0.10 + 0.32 * uWind.z) * mix(0.28, 1.0, calm);
    vec3 N = normalize(vec3(n.x, 1.0, n.y));
    float nv = max(dot(N, -view), 0.02);
    float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
    vec3 R = reflect(view, N);
    R.y = abs(R.y) + 0.02;
    vec3 sky = skyRadiance(normalize(R));
    vec3 body = mix(vec3(0.050, 0.120, 0.105), vec3(0.010, 0.050, 0.068), smoothstep(0.55, 1.0, shore)) * lit;
    vec3 H = normalize(uSunDir - view);
    float spec = pow(max(dot(N, H), 0.0), mix(90.0, 320.0, calm)) * mix(1.2, 5.0, calm);
    return mix(body, sky, F) + uSunColor * spec;
  }
`;

let shared: THREE.MeshLambertMaterial | null = null;

/** One material for all terrain meshes (near and far). Meshes use route coordinates and no rotation. */
export function groundMaterial(): THREE.MeshLambertMaterial {
  shared ??= worldMaterial(
    new THREE.MeshLambertMaterial(),
    'ground',
    (s) => {
      s.vertexShader = s.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec4 surf;
          attribute vec3 aux;
          varying vec4 vSurf;
          varying vec3 vAux;
          varying vec3 vP;
          varying float vUp;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vSurf = surf; vAux = aux; vP = position; vUp = normal.y;`,
        );
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec4 vSurf;
          varying vec3 vAux;
          varying vec3 vP;
          varying float vUp;
          ${FIELDS_GLSL}
          ${GROUND_GLSL}
          ${SKY_GLSL}`,
        )
        .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>\n${WATER_GLSL}`)
        .replace(
          '#include <color_fragment>',
          `diffuseColor.rgb = groundAlbedo(vP.xz, vSurf, vAux, normalize(vec3(0.0, vUp, sqrt(max(0.0, 1.0 - vUp * vUp)))).y, vP.y);
          float beach = smoothstep(0.22, 0.4, vSurf.w);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.27, 0.21) * (0.7 + 0.6 * texture2D(tGround, vP.xz * 0.3).a), beach);`,
        )
        .replace(
          '#include <opaque_fragment>',
          `float lake = smoothstep(0.47, 0.53, vSurf.w);
          if (lake > 0.0) {
            vec3 lit = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) / max(diffuseColor.rgb, vec3(0.02));
            outgoingLight = mix(outgoingLight, waterRadiance(vP.xz, normalize(vFogRay), vSurf.w, lit), lake);
          }
          #include <opaque_fragment>`,
        );
    },
    textureUniforms,
  );
  return shared;
}
