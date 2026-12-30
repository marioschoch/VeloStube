import { useEffect, useRef, useState } from 'react';
import { World } from '@/world/World';
import { FpsMeter } from '@/world/fps';
import { downgrade, QUALITY_DOWNGRADE_EVENT } from '@/world/quality';
import { getOthers, getSelfLane } from '@/world/others';
import { cameraEvents } from '@/ride/actions';
import { getSession } from '@/ride/manager';
import { captureShot, nextShotAt } from '@/ride/screenshots';
import { getSettings, useSettings } from '@/store/settings';
import { db } from '@/db/db';
import { builtinDef } from '@/routes/builtin/load';
import { isPublicRouteId, publicTerrainBytes } from '@/routes/public';
import { loadTerrain, loadTerrainBytes, type TerrainData } from '@/world/terrain/data';
import { syntheticTerrain } from '@/world/synth';
import { hashSeed } from '@/world/rng';
import type { ProcessedRoute } from '@/routes/model';

/** Real terrain: built-in file, a public route's file, or one built for an imported route; null → generated. */
async function terrainFor(route: ProcessedRoute): Promise<TerrainData | null> {
  try {
    const def = builtinDef(route.id);
    if (def) return await loadTerrain(def.terrainUrl);
    const bytes = isPublicRouteId(route.id)
      ? await publicTerrainBytes(route.id)
      : ((await db.terrains.get(route.id))?.bytes ?? null);
    return bytes ? await loadTerrainBytes(`${route.id}:${bytes.length}`, bytes, route.id) : null;
  } catch (err) {
    console.warn('terrain unavailable, generating a landscape', err);
    return null;
  }
}

declare global {
  interface Window {
    __velostubeWorld?: {
      fps: number;
      frameMs: number;
      quality: string;
      chunks: number[];
      info: () => unknown;
      camera: string;
      realTerrain: boolean;
      terrainTiles: number;
      buildings: number;
      ready: boolean;
      scale: number;
      weather: string;
    };
  }
}

const LITE_KEY = 'velostube.graphics.lite';

/** This computer needed the emergency gear below "low" before (per device, so not a synced setting). */
function remembersLite(): boolean {
  try {
    return localStorage.getItem(LITE_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberLite(on: boolean): void {
  try {
    if (on) localStorage.setItem(LITE_KEY, '1');
    else localStorage.removeItem(LITE_KEY);
  } catch {
    // private mode: it is found out again next time
  }
}

/** Slightly less than 1/60 s, so that a 60 Hz display never skips. */
const MIN_FRAME_MS = 14.5;

/** Mounts the Three.js world and drives it from the active session (imperative, no React in the hot path). */
export function World3D() {
  const ref = useRef<HTMLCanvasElement>(null);
  const quality = useSettings((s) => s.settings.quality);
  const weather = useSettings((s) => s.settings.weather);
  const worldRef = useRef<World | null>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    const session = getSession();
    if (!canvas || !session || !session.course.route) return;
    let cancelled = false;
    let teardown: (() => void) | null = null;
    const route = session.course.route;
    void (async () => {
      const real = await terrainFor(route);
      const terrain = real?.routeId === route.id ? real : await syntheticTerrain(route);
      if (!cancelled) teardown = mount(canvas, session, terrain, terrain !== real);
    })();
    return () => {
      cancelled = true;
      teardown?.();
    };
  }, []);

  function mount(
    canvas: HTMLCanvasElement,
    session: NonNullable<ReturnType<typeof getSession>>,
    terrain: TerrainData,
    synthetic: boolean,
  ): () => void {
    // everybody on the same route on the same day rides in the same weather
    const day = new Date().toISOString().slice(0, 10);
    const world = new World(canvas, session.course, getSettings().quality, terrain, {
      synthetic,
      weather: getSettings().weather,
      lite: remembersLite(),
      weatherSeed: hashSeed(`${session.course.id}:${day}`),
    });
    worldRef.current = world;
    let ready = false;
    void world.ready.then(() => {
      ready = true;
      meter.reset();
      if (worldRef.current === world) setShown(true);
    });
    const meter = new FpsMeter();
    const resize = () => world.resize(canvas.clientWidth, canvas.clientHeight);
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const offCam = cameraEvents.on(() => world.toggleCamera());
    let renderD = session.courseD;
    let last = performance.now();
    let raf = 0;
    let shotAt = nextShotAt(session.movingSec);
    const L = session.course.length;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const s = getSession();
      if (!s) return;
      // fast displays: 60 pictures a second are enough, the rest of the graphics card stays cool
      if (now - last < MIN_FRAME_MS) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const t0 = performance.now();
      // Extrapolate the 20 Hz physics position, then chase it smoothly.
      const ahead = Math.min(0.1, Math.max(0, (now - s.lastTickMs) / 1000));
      let target = s.courseD + s.v * s.direction * ahead;
      if (s.course.loop && Number.isFinite(L)) {
        let delta = target - renderD;
        if (delta > L / 2) delta -= L;
        if (delta < -L / 2) delta += L;
        target = renderD + delta;
      }
      renderD += s.v * s.direction * dt;
      renderD += (target - renderD) * (1 - Math.exp(-dt * 8));
      if (s.course.loop && Number.isFinite(L)) renderD = ((renderD % L) + L) % L;
      const st = getSettings();
      const others = getOthers();
      world.frame(
        dt,
        {
          id: 'self',
          name: st.displayName,
          color: st.riderColor,
          d: renderD,
          lane: getSelfLane(),
          cadence: s.live.cadenceRpm,
          speed: s.v,
          direction: s.direction,
          opacity: 1,
          powerW: s.live.powerW,
          braking: s.braking > 0.4,
        },
        others,
        s.movingSec,
      );
      if (ready && s.status === 'running' && s.movingSec >= shotAt) {
        shotAt = nextShotAt(s.movingSec);
        captureShot(canvas, s.id, s.movingSec);
      }
      // Solo rides feel the weather; in a group everybody has the same conditions.
      s.air = others.length ? { x: 0, z: 0, wet: 0 } : world.air;
      const advice = ready ? meter.tick(dt, performance.now() - t0, world.renderScale, world.minScale) : null;
      if (advice?.scale !== undefined) world.setRenderScale(advice.scale);
      if (advice?.downgrade) {
        const next = downgrade(world.quality);
        if (!next && !world.lite) {
          world.setQuality('low', true);
          rememberLite(true);
        }
        if (next) {
          world.setQuality(next);
          void useSettings.getState().update({ quality: next });
          window.dispatchEvent(new CustomEvent(QUALITY_DOWNGRADE_EVENT, { detail: next }));
        }
      }
      window.__velostubeWorld = {
        fps: meter.fps,
        frameMs: meter.frameMs,
        quality: world.quality,
        chunks: world.loadedChunks,
        info: () => world.info(),
        camera: world.rig.mode,
        realTerrain: world.realTerrain,
        terrainTiles: world.terrainTiles,
        buildings: world.buildings,
        ready,
        scale: world.renderScale,
        weather: world.weather.wanted,
      };
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      offCam();
      world.dispose();
      worldRef.current = null;
    };
  }

  useEffect(() => {
    const world = worldRef.current;
    if (!world || quality === world.quality) return;
    // choosing a preset by hand starts with a clean slate
    rememberLite(false);
    world.setQuality(quality);
  }, [quality]);

  useEffect(() => {
    worldRef.current?.setWeather(weather);
  }, [weather]);

  return (
    <canvas
      ref={ref}
      className={shown ? 'world-canvas world-ready' : 'world-canvas'}
      data-testid="world-canvas"
    />
  );
}
