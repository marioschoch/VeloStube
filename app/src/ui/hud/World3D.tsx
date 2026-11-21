import { useEffect, useRef } from 'react';
import { World } from '@/world/World';
import { FpsMeter } from '@/world/fps';
import { downgrade, QUALITY_DOWNGRADE_EVENT } from '@/world/quality';
import { getOthers, getSelfLane } from '@/world/others';
import { cameraEvents } from '@/ride/actions';
import { getSession } from '@/ride/manager';
import { getSettings, useSettings } from '@/store/settings';
import { db } from '@/db/db';
import { builtinDef } from '@/routes/builtin/load';
import { isPublicRouteId, publicTerrainBytes } from '@/routes/public';
import { loadTerrain, loadTerrainBytes, type TerrainData } from '@/world/terrain/data';
import type { ProcessedRoute } from '@/routes/model';

/** Real terrain: built-in file, a public route's file, or one built for an imported route; null → generated world. */
async function terrainFor(route: ProcessedRoute): Promise<TerrainData | null> {
  try {
    const def = builtinDef(route.id);
    if (def) return await loadTerrain(def.terrainUrl);
    const bytes = isPublicRouteId(route.id)
      ? await publicTerrainBytes(route.id)
      : ((await db.terrains.get(route.id))?.bytes ?? null);
    return bytes ? await loadTerrainBytes(`${route.id}:${bytes.length}`, bytes, route.id) : null;
  } catch (err) {
    console.warn('terrain unavailable, using the generated world', err);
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
    };
  }
}

/** Mounts the Three.js world and drives it from the active session (imperative, no React in the hot path). */
export function World3D() {
  const ref = useRef<HTMLCanvasElement>(null);
  const quality = useSettings((s) => s.settings.quality);
  const worldRef = useRef<World | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    const session = getSession();
    if (!canvas || !session || !session.course.route) return;
    let cancelled = false;
    let teardown: (() => void) | null = null;
    void terrainFor(session.course.route).then((terrain) => {
      if (cancelled) return;
      teardown = mount(canvas, session, terrain);
    });
    return () => {
      cancelled = true;
      teardown?.();
    };
  }, []);

  function mount(
    canvas: HTMLCanvasElement,
    session: NonNullable<ReturnType<typeof getSession>>,
    terrain: TerrainData | null,
  ): () => void {
    const world = new World(canvas, session.course, getSettings().quality, terrain);
    worldRef.current = world;
    const meter = new FpsMeter();
    const resize = () => world.resize(canvas.clientWidth, canvas.clientHeight);
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const offCam = cameraEvents.on(() => world.toggleCamera());
    let renderD = session.courseD;
    let last = performance.now();
    let raf = 0;
    const L = session.course.length;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const s = getSession();
      if (!s) return;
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
        },
        getOthers(),
      );
      if (meter.tick(dt, performance.now() - t0)) {
        const next = downgrade(world.quality);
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
    worldRef.current?.setQuality(quality);
  }, [quality]);

  return <canvas ref={ref} className="world-canvas" data-testid="world-canvas" />;
}
