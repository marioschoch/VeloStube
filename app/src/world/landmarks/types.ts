import type * as THREE from 'three';

/**
 * A building or monument that a route is known for, modelled by hand and put where it really stands. The files next
 * to this one hold the landmarks of one built-in route each (`<slug>.ts`, listed in index.ts).
 */
export interface RouteLandmark {
  name: string;
  /** LV95 position of the model's origin. */
  e: number;
  n: number;
  /** Compass direction (degrees, 0 = north, 90 = east) that the front of the model (+z) looks to. */
  facing: number;
  /** Radius (m) in which the buildings of the map are left out, because the model replaces them (default 0). */
  replaceM?: number;
  /** Radius (m) kept free of trees, plants and roadside props (default: `replaceM`). */
  clearM?: number;
  /** Height (m) of the model's origin above the ground there (default 0). */
  lift?: number;
  /** Stands over or right beside the road on purpose (gate, covered bridge): only then may `clearM` touch it. */
  overRoad?: boolean;
  /**
   * The model in metres, y up, front towards +z, ground at y = 0. Called once when the ride is loaded; see kit.ts for
   * the parts. One mesh per landmark is best (`model(parts)`).
   */
  build: () => THREE.Object3D;
}

/** Circle (LV95) around a landmark. */
export interface Clearing {
  e: number;
  n: number;
  r: number;
}

export const inClearing = (list: readonly Clearing[], e: number, n: number): boolean =>
  list.some((c) => (c.e - e) ** 2 + (c.n - n) ** 2 < c.r * c.r);
