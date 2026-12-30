/**
 * Weather of a ride. A weather is a set of numbers (light, haze, wind, wetness, precipitation) plus a sky; the
 * controller blends the current state towards the wanted one, so changes roll in over half a minute.
 */
import * as THREE from 'three';
import type { WeatherSetting } from '@/store/settingsModel';
import { worldUniforms } from './atmosphere';
import { rng } from './rng';
import skyMeta from './assets/sky.json';

export type SkyId = keyof typeof skyMeta.skies;
export type WeatherId = Exclude<WeatherSetting, 'auto'>;

const SKY_URLS: Record<SkyId, string> = {
  fair: new URL('./assets/sky-fair.webp', import.meta.url).href,
  clear: new URL('./assets/sky-clear.webp', import.meta.url).href,
  golden: new URL('./assets/sky-golden.webp', import.meta.url).href,
  overcast: new URL('./assets/sky-overcast.webp', import.meta.url).href,
  rain: new URL('./assets/sky-rain.webp', import.meta.url).href,
  mist: new URL('./assets/sky-mist.webp', import.meta.url).href,
};

interface WeatherDef {
  sky: SkyId;
  /** Haze density per metre. */
  haze: number;
  /** Ground fog density per metre. */
  mist: number;
  veil: number;
  /** 0 calm … 1 stormy. */
  wind: number;
  wet: number;
  snow: number;
  rainfall: number;
  snowfall: number;
  dusk: number;
  /** Multiplier on the ambient light. */
  ambient: number;
}

const DEFS: Record<WeatherId, WeatherDef> = {
  sunny: { sky: 'fair', haze: 0.00004, mist: 0, veil: 0, wind: 0.3, wet: 0, snow: 0, rainfall: 0, snowfall: 0, dusk: 0, ambient: 1 }, // prettier-ignore
  clear: { sky: 'clear', haze: 0.000035, mist: 0, veil: 0, wind: 0.2, wet: 0, snow: 0, rainfall: 0, snowfall: 0, dusk: 0, ambient: 1 }, // prettier-ignore
  evening: { sky: 'golden', haze: 0.00009, mist: 0, veil: 0, wind: 0.15, wet: 0, snow: 0, rainfall: 0, snowfall: 0, dusk: 0.75, ambient: 1.4 }, // prettier-ignore
  cloudy: { sky: 'overcast', haze: 0.00012, mist: 0, veil: 0, wind: 0.5, wet: 0, snow: 0, rainfall: 0, snowfall: 0, dusk: 0, ambient: 1.05 }, // prettier-ignore
  rain: { sky: 'rain', haze: 0.0003, mist: 0, veil: 0.35, wind: 0.7, wet: 1, snow: 0, rainfall: 1, snowfall: 0, dusk: 0.25, ambient: 1.75 }, // prettier-ignore
  fog: { sky: 'mist', haze: 0.0004, mist: 0.0035, veil: 0.9, wind: 0.08, wet: 0.35, snow: 0, rainfall: 0, snowfall: 0, dusk: 0.1, ambient: 1 }, // prettier-ignore
  snow: { sky: 'overcast', haze: 0.0011, mist: 0, veil: 0.75, wind: 0.3, wet: 0.1, snow: 1, rainfall: 0, snowfall: 1, dusk: 0.15, ambient: 1.1 }, // prettier-ignore
};

/** Below this the light would graze the ground; photographs with a lower sun are lit from here. */
const MIN_LIGHT_ELEVATION = 19;
/** Weathers blend over this many seconds. */
export const BLEND_SEC = 25;

/** What "auto" picks from, by share: mostly fine weather, because people ride for the view. */
const AUTO: [WeatherId, number][] = [
  ['sunny', 0.4],
  ['clear', 0.2],
  ['evening', 0.15],
  ['cloudy', 0.12],
  ['fog', 0.05],
  ['rain', 0.08],
];
const AUTO_BLOCK_SEC = 14 * 60;

/** Automatic weather: changes every quarter of an hour or so, the same for everyone with the same seed. */
export function autoWeather(seed: number, sec: number): WeatherId {
  const pick = (block: number): WeatherId => {
    let r = rng(seed ^ Math.imul(block + 1, 2654435761))();
    for (const [id, p] of AUTO) {
      r -= p;
      if (r < 0) return id;
    }
    return 'sunny';
  };
  const block = Math.floor(sec / AUTO_BLOCK_SEC);
  const w = pick(block);
  // rides start dry and nobody gets two wet blocks in a row
  const wet = (x: WeatherId) => x === 'rain' || x === 'fog';
  if (wet(w) && (block === 0 || wet(pick(block - 1)))) return 'cloudy';
  return w;
}

export interface WeatherState {
  haze: number;
  mist: number;
  veil: number;
  wind: number;
  wet: number;
  snow: number;
  rainfall: number;
  snowfall: number;
  dusk: number;
  sunStrength: number;
  sunElevation: number;
}

const skyCache = new Map<string, Promise<THREE.Texture>>();

/** Load a sky strip, scaled down for weak graphics (4096 px need 16 MB of video memory, 2048 px need 4 MB). */
function loadSky(id: SkyId, width: number): Promise<THREE.Texture> {
  const key = `${id}@${width}`;
  let p = skyCache.get(key);
  if (!p) {
    p = (async () => {
      const blob = await (await fetch(SKY_URLS[id])).blob();
      const bmp = await createImageBitmap(blob, {
        resizeWidth: width,
        resizeHeight: width / 4,
        resizeQuality: 'high',
        imageOrientation: 'flipY',
      });
      const t = new THREE.Texture(bmp);
      t.flipY = false;
      t.colorSpace = THREE.NoColorSpace;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      t.wrapS = THREE.RepeatWrapping;
      t.needsUpdate = true;
      return t;
    })();
    p.catch(() => skyCache.delete(key));
    skyCache.set(key, p);
  }
  return p;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export class Weather {
  readonly state: WeatherState;
  current: WeatherId;
  private target: WeatherId;
  /** Blend progress 0..1 towards `target`. */
  private k = 1;
  private skyReady = true;
  private windPhase = 0;
  readonly ambientColor = new THREE.Color();
  readonly sunColor = new THREE.Color();
  private disposed = false;

  constructor(
    first: WeatherId,
    /** World azimuth (rad, atan2(z, x)) the sun stands at. */
    private readonly sunAzimuth: number,
    private readonly skyWidth: number,
    /** Direction the wind blows to (rad, atan2(z, x)). */
    private readonly windAzimuth: number,
  ) {
    this.current = first;
    this.target = first;
    this.state = this.blend(first, first, 1);
    worldUniforms.uSkyMix.value = 0;
    this.apply();
  }

  /** Resolves when the first sky is on screen. */
  async ready(): Promise<void> {
    const t = await loadSky(DEFS[this.current].sky, this.skyWidth);
    if (this.disposed) return;
    worldUniforms.uSkyA.value = t;
    worldUniforms.uSkyYaw.value.x = this.sunAzimuth;
  }

  get wanted(): WeatherId {
    return this.target;
  }

  /** Change the weather; `instant` skips the blend. */
  set(id: WeatherId, instant = false): void {
    if (id === this.target && !instant) return;
    if (this.k < 1) this.finish();
    this.target = id;
    this.k = 0;
    this.skyReady = false;
    void loadSky(DEFS[id].sky, this.skyWidth)
      .then((t) => {
        if (this.disposed || this.target !== id) return;
        worldUniforms.uSkyB.value = t;
        worldUniforms.uSkyYaw.value.y = this.sunAzimuth;
        this.skyReady = true;
        if (instant) this.finish();
      })
      .catch(() => {
        if (this.target === id) this.target = this.current;
        this.k = 1;
      });
  }

  private finish(): void {
    if (this.skyReady) worldUniforms.uSkyA.value = worldUniforms.uSkyB.value;
    this.current = this.target;
    this.k = 1;
    worldUniforms.uSkyMix.value = 0;
    this.freeUnused();
    Object.assign(this.state, this.blend(this.current, this.current, 1));
    this.apply();
  }

  /** Only the visible skies stay in video memory. */
  private freeUnused(): void {
    const keep = worldUniforms.uSkyA.value;
    for (const [k, p] of skyCache)
      void p.then((t) => {
        if (
          t !== keep &&
          t !== worldUniforms.uSkyA.value &&
          k !== `${DEFS[this.target].sky}@${this.skyWidth}`
        ) {
          t.dispose();
          skyCache.delete(k);
        }
      });
  }

  private blend(a: WeatherId, b: WeatherId, k: number): WeatherState {
    const A = DEFS[a];
    const B = DEFS[b];
    const sa = skyMeta.skies[A.sky];
    const sb = skyMeta.skies[B.sky];
    const s = k * k * (3 - 2 * k);
    const mix3 = (x: number[], y: number[], out: THREE.Color, fx = 1, fy = 1) =>
      out.setRGB(
        lerp(x[0]! * fx, y[0]! * fy, s),
        lerp(x[1]! * fx, y[1]! * fy, s),
        lerp(x[2]! * fx, y[2]! * fy, s),
      );
    mix3(sa.ambient, sb.ambient, this.ambientColor, A.ambient, B.ambient);
    mix3(sa.sunColor, sb.sunColor, this.sunColor);
    mix3(sa.haze, sb.haze, worldUniforms.uHaze.value);
    mix3(sa.hazeSun, sb.hazeSun, worldUniforms.uHazeSun.value);
    // the sea of clouds around the photographed sun is brighter than any haze should be
    const hs = worldUniforms.uHazeSun.value;
    const peak = Math.max(hs.r, hs.g, hs.b);
    if (peak > 1.6) hs.multiplyScalar(1.6 / peak);
    return {
      haze: lerp(A.haze, B.haze, s),
      mist: lerp(A.mist, B.mist, s),
      veil: lerp(A.veil, B.veil, s),
      wind: lerp(A.wind, B.wind, s),
      // roads take a while to get wet and dry slowly
      wet: lerp(A.wet, B.wet, B.wet > A.wet ? s : k * k * k),
      snow: lerp(A.snow, B.snow, k),
      rainfall: lerp(A.rainfall, B.rainfall, s),
      snowfall: lerp(A.snowfall, B.snowfall, s),
      dusk: lerp(A.dusk, B.dusk, s),
      sunStrength: lerp(sa.sunStrength, sb.sunStrength, s),
      sunElevation: lerp(
        Math.max(MIN_LIGHT_ELEVATION, sa.sunElevation),
        Math.max(MIN_LIGHT_ELEVATION, sb.sunElevation),
        s,
      ),
    };
  }

  private apply(): void {
    const st = this.state;
    const u = worldUniforms;
    const el = THREE.MathUtils.degToRad(st.sunElevation);
    u.uSunDir.value.set(
      Math.cos(el) * Math.cos(this.sunAzimuth),
      Math.sin(el),
      Math.cos(el) * Math.sin(this.sunAzimuth),
    );
    u.uSunColor.value.copy(this.sunColor).multiplyScalar(st.sunStrength / 3.4);
    u.uHazeDensity.value = st.haze;
    u.uMist.value.x = st.mist;
    u.uWet.value = st.wet;
    u.uSnow.value = st.snow;
    u.uDusk.value = st.dusk;
  }

  update(dt: number): void {
    if (this.k < 1 && this.skyReady) {
      this.k = Math.min(1, this.k + dt / BLEND_SEC);
      if (this.k >= 1) this.finish();
      else {
        Object.assign(this.state, this.blend(this.current, this.target, this.k));
        worldUniforms.uSkyMix.value = this.k * this.k * (3 - 2 * this.k);
      }
      this.apply();
    }
    // gusts: strength breathes, direction wanders a little
    this.windPhase += dt;
    const p = this.windPhase;
    const gust = 0.85 + 0.25 * Math.sin(p * 0.21) + 0.15 * Math.sin(p * 0.53 + 1);
    const az = this.windAzimuth + 0.25 * Math.sin(p * 0.05);
    worldUniforms.uWind.value.set(Math.cos(az), Math.sin(az), this.state.wind * gust);
  }

  dispose(): void {
    this.disposed = true;
    for (const p of skyCache.values()) void p.then((t) => t.dispose());
    skyCache.clear();
  }
}
