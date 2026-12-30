/**
 * Shared look of every world material: one set of uniforms (time, wind, sun, haze, wetness, snow) and one fog
 * model with aerial perspective. All materials go through `worldMaterial()`, so weather changes reach the whole
 * scene by writing a few uniforms, without recompiling shaders.
 */
import * as THREE from 'three';

function blankTexture(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([120, 150, 185, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

/** Encoding of the sky strips, see tools/world-assets/sky.py. */
const SKY_RANGE = '3.0';

/** `skyRadiance(dir)`: scene-linear sky light in a direction, haze towards the horizon included. */
export const SKY_GLSL = /* glsl */ `
  uniform sampler2D uSkyA;
  uniform sampler2D uSkyB;
  uniform vec2 uSkyYaw;
  uniform float uSkyMix;
  vec3 skyStrip(sampler2D t, vec3 dir, float yaw) {
    float el = degrees(asin(clamp(dir.y, -1.0, 1.0)));
    float u = 0.5 + (atan(dir.z, dir.x) - yaw) / 6.2831853;
    // explicit LOD: the derivative jumps at the seam of the strip
    vec3 c = textureLod(t, vec2(u, clamp((el + 4.0) / 94.0, 0.004, 0.996)), 0.0).rgb;
    return pow(c, vec3(2.2)) * ${SKY_RANGE};
  }
  vec3 skyRadiance(vec3 dir) {
    vec3 c = skyStrip(uSkyA, dir, uSkyYaw.x);
    if (uSkyMix > 0.001) c = mix(c, skyStrip(uSkyB, dir, uSkyYaw.y), uSkyMix);
    return c;
  }
`;

export const worldUniforms = {
  /** Seconds, wrapped; drives wind and water. */
  uTime: { value: 0 },
  /** Wind: xy = unit direction in world x/z it blows TO, z = strength (0 calm … 1 stormy). */
  uWind: { value: new THREE.Vector3(0.8, 0.6, 0.35) },
  /** Unit vector towards the sun. */
  uSunDir: { value: new THREE.Vector3(-0.5, 0.6, 0.4).normalize() },
  uSunColor: { value: new THREE.Color(1, 0.94, 0.82) },
  /** Haze colour away from / towards the sun (linear). */
  uHaze: { value: new THREE.Color(0.55, 0.68, 0.82) },
  uHazeSun: { value: new THREE.Color(0.9, 0.82, 0.7) },
  /** Haze density per metre at ground level. */
  uHazeDensity: { value: 0.00009 },
  /** Low ground fog: x = density per metre, y = base height (world y), z = falloff per metre. */
  uMist: { value: new THREE.Vector3(0, 0, 0.02) },
  /** 0 dry … 1 soaked (darker, glossy road and ground). */
  uWet: { value: 0 },
  /** 0 none … 1 snow-covered. */
  uSnow: { value: 0 },
  /** 0 day … 1 dusk: lamps and windows glow. */
  uDusk: { value: 0 },
  /** Sky strips (sky.py) being cross-faded, their yaw (sun azimuth, rad) and the mix. */
  uSkyA: { value: blankTexture() as THREE.Texture },
  uSkyB: { value: blankTexture() as THREE.Texture },
  uSkyYaw: { value: new THREE.Vector2() },
  uSkyMix: { value: 0 },
  /** World offset of the re-centred scene: route coordinates = world position + offset. */
  uOffset: { value: new THREE.Vector3() },
};

const FOG_PARS_VERTEX = /* glsl */ `
#ifdef WORLD_FOG
  varying vec3 vFogRay;
#endif
#ifdef USE_FOG
  varying float vFogDepth;
#endif
`;
const FOG_VERTEX = /* glsl */ `
#ifdef WORLD_FOG
  // camera → vertex in world axes (view rotation transposed)
  vFogRay = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
#endif
#ifdef USE_FOG
  vFogDepth = -mvPosition.z;
#endif
`;
const FOG_PARS_FRAGMENT = /* glsl */ `
#ifdef WORLD_FOG
  varying vec3 vFogRay;
  uniform vec3 uHaze;
  uniform vec3 uHazeSun;
  uniform vec3 uSunDir;
  uniform float uHazeDensity;
  uniform vec3 uMist;
  vec3 worldHazeColor(vec3 dir) {
    float s = max(dot(dir, uSunDir), 0.0);
    return mix(uHaze, uHazeSun, s * s * s * 0.85);
  }
  vec3 applyWorldFog(vec3 col) {
    float dist = length(vFogRay);
    vec3 dir = vFogRay / max(dist, 1e-4);
    float f = 1.0 - exp(-dist * uHazeDensity);
    if (uMist.x > 0.0) {
      // exponential height fog integrated along the ray
      float k = uMist.z;
      float h0 = max(cameraPosition.y - uMist.y, 0.0) * k;
      float dh = dir.y * dist * k;
      float integ = abs(dh) > 1e-3 ? (1.0 - exp(-clamp(dh, -20.0, 20.0))) / dh : 1.0;
      f = 1.0 - (1.0 - f) * exp(-uMist.x * dist * exp(-h0) * integ);
    }
    return mix(col, worldHazeColor(dir), clamp(f, 0.0, 1.0));
  }
#endif
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif
`;
/** Runs where three.js applies fog: after tone mapping, so the haze goes through the same tone curve. */
const FOG_FRAGMENT = /* glsl */ `
#if defined( WORLD_FOG )
#elif defined( USE_FOG )
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;

THREE.ShaderChunk.fog_pars_vertex = FOG_PARS_VERTEX;
THREE.ShaderChunk.fog_vertex = FOG_VERTEX;
THREE.ShaderChunk.fog_pars_fragment = FOG_PARS_FRAGMENT;
THREE.ShaderChunk.fog_fragment = FOG_FRAGMENT;

/** Wind sway for vertex shaders: world-space offset for a point with flexibility `flex` (0 = rigid). */
export const WIND_GLSL = /* glsl */ `
  uniform float uTime;
  uniform vec3 uWind;
  vec3 windSway(vec3 wp, float flex) {
    // gusts roll over the landscape in the wind direction, small flutter on top
    float along = dot(wp.xz, uWind.xy);
    float gust = 0.55 + 0.45 * sin(along * 0.045 - uTime * (0.7 + 1.5 * uWind.z));
    float flutter = sin(uTime * 3.7 + wp.x * 1.3 + wp.z * 1.7) * 0.35 + sin(uTime * 2.1 + wp.x * 0.37) * 0.3;
    float a = uWind.z * flex * (gust + flutter * (0.35 + 0.65 * gust));
    return vec3(uWind.x * a, -0.25 * abs(a) * flex, uWind.y * a);
  }
`;

type Shader = THREE.WebGLProgramParametersWithUniforms;

/** Give a material the shared uniforms and the haze. `key` must be unique per distinct `patch`. */
export function worldMaterial<M extends THREE.Material>(
  m: M,
  key: string,
  patch?: (shader: Shader) => void,
  uniforms: Record<string, THREE.IUniform> = {},
): M {
  m.defines = { ...(m.defines ?? {}), WORLD_FOG: '' };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, worldUniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <tonemapping_fragment>',
      '#ifdef WORLD_FOG\n  gl_FragColor.rgb = applyWorldFog(gl_FragColor.rgb);\n#endif\n#include <tonemapping_fragment>',
    );
    patch?.(shader);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

/** Renderer settings every scene (world, labs) shares. */
export function configureRenderer(r: THREE.WebGLRenderer): void {
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 0.9;
}
