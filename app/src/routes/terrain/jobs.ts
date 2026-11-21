/**
 * Terrain builds for imported routes (SPEC §8.5): one job per route, run in a Web Worker, result stored in
 * IndexedDB (db.terrains). Jobs live as long as the tab; an interrupted build can be started again.
 */
import { create } from 'zustand';
import { db } from '@/db/db';
import type { ProcessedRoute } from '../model';
import { insideSwitzerland } from '../lv95';
import { buildTerrain, planTerrain, type BuildPhase, type TrackPoint } from './build';
import type { BuildMessage, BuildRequest } from './worker';

export type TerrainJob =
  { status: 'building'; fraction: number; phase: BuildPhase } | { status: 'error'; message: string };

interface JobsState {
  jobs: Record<string, TerrainJob>;
  /** Bumped whenever a terrain was stored (lets lists re-query db.terrains). */
  version: number;
}

export const useTerrainJobs = create<JobsState>(() => ({ jobs: {}, version: 0 }));

function setJob(id: string, job: TerrainJob | null): void {
  useTerrainJobs.setState((s) => {
    const jobs = { ...s.jobs };
    if (job) jobs[id] = job;
    else delete jobs[id];
    return { jobs };
  });
}

export function trackOf(route: ProcessedRoute): TrackPoint[] {
  return route.points.map((p) => ({ e: p.x, n: p.z }));
}

/** Why a route cannot get a real terrain, or 'ok'. */
export type TerrainEligibility = 'ok' | 'outside' | 'tooLarge' | 'notOwn';

export function terrainEligibility(route: ProcessedRoute): TerrainEligibility {
  if (route.meta.builtin || route.meta.public) return 'notOwn';
  const inside =
    route.points.filter((p) => insideSwitzerland(p.x, p.z)).length / Math.max(1, route.points.length);
  if (route.meta.elevationSource !== 'swisstopo' || inside < 0.95) return 'outside';
  return planTerrain(trackOf(route)) ? 'ok' : 'tooLarge';
}

export async function hasTerrain(routeId: string): Promise<boolean> {
  return (await db.terrains.where('routeId').equals(routeId).count()) > 0;
}

export async function terrainIds(): Promise<Set<string>> {
  return new Set((await db.terrains.toCollection().primaryKeys()) as string[]);
}

/** Routes whose stored terrain predates the 'high' detail (no buildings, trees or town signs). */
export async function oldTerrainIds(): Promise<Set<string>> {
  return new Set((await db.terrains.filter((r) => r.detail !== 'high').primaryKeys()) as string[]);
}

const cancels = new Map<string, () => void>();

function run(
  routeId: string,
  track: TrackPoint[],
  onProgress: (fraction: number, phase: BuildPhase) => void,
): { promise: Promise<Uint8Array>; cancel: () => void } {
  if (typeof Worker === 'undefined') {
    const ctl = new AbortController();
    return {
      promise: buildTerrain(track, { routeId, onProgress, signal: ctl.signal }),
      cancel: () => ctl.abort(),
    };
  }
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  let reject: (err: Error) => void = () => undefined;
  const promise = new Promise<Uint8Array>((resolve, rej) => {
    reject = rej;
    worker.onmessage = (ev: MessageEvent<BuildMessage>) => {
      const m = ev.data;
      if (m.type === 'progress') onProgress(m.fraction, m.phase);
      else if (m.type === 'done') resolve(m.bytes);
      else rej(new Error(m.message));
    };
    worker.onerror = (ev) => rej(new Error(ev.message || 'terrain worker failed'));
    const req: BuildRequest = { type: 'build', routeId, track };
    worker.postMessage(req);
  }).finally(() => worker.terminate());
  return { promise, cancel: () => reject(new Error('cancelled')) };
}

/** Starts (or joins) the terrain build of an imported route. Resolves when stored; never rejects. */
export async function startTerrainBuild(route: ProcessedRoute): Promise<boolean> {
  const id = route.id;
  if (useTerrainJobs.getState().jobs[id]?.status === 'building') return false;
  setJob(id, { status: 'building', fraction: 0, phase: 'far' });
  const job = run(id, trackOf(route), (fraction, phase) =>
    setJob(id, { status: 'building', fraction, phase }),
  );
  cancels.set(id, job.cancel);
  try {
    const bytes = await job.promise;
    await db.terrains.put({ routeId: id, bytes, createdAt: Date.now(), detail: 'high' });
    setJob(id, null);
    useTerrainJobs.setState((s) => ({ version: s.version + 1 }));
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    setJob(id, message === 'cancelled' ? null : { status: 'error', message });
    return false;
  } finally {
    cancels.delete(id);
  }
}

export function cancelTerrainBuild(routeId: string): void {
  cancels.get(routeId)?.();
}
