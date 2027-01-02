/** Hand-made landmarks of the built-in routes, loaded with the route they belong to. */
import type { RouteLandmark } from './types';

export type { RouteLandmark } from './types';

const FILES = import.meta.glob<{ LANDMARKS: RouteLandmark[] }>([
  './*.ts',
  '!./index.ts',
  '!./kit.ts',
  '!./types.ts',
]);

/** Ids of the routes that have some. */
export const LANDMARK_ROUTES = Object.keys(FILES).map((f) => `builtin-${f.slice(2, -3)}`);

export async function loadLandmarks(routeId: string): Promise<RouteLandmark[]> {
  const load = FILES[`./${routeId.replace(/^builtin-/, '')}.ts`];
  if (!load || !routeId.startsWith('builtin-')) return [];
  try {
    return (await load()).LANDMARKS;
  } catch (err) {
    console.warn('landmarks failed to load', routeId, err);
    return [];
  }
}
