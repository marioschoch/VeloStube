import type { QualityPreset } from '@/store/settingsModel';

/** Quality presets (SPEC §9.5). Everything that costs video memory, fill rate or draw calls hangs off these. */
export interface QualityConfig {
  pixelRatioMax: number;
  /** Lowest render scale the adaptive resolution may fall to before the preset itself is lowered. */
  minScale: number;
  antialias: boolean;
  /** Shadow map size, 0 = soft blob shadows only. */
  shadowMap: number;
  /** Redraw the shadow map only every few metres: scenery only, riders get a soft blob. */
  shadowStatic: boolean;
  /** Radius (m) of the fine ground tiles in front of the rider. */
  groundRadius: number;
  /** Radius (m) of trees and buildings in front of the rider. */
  featureRadius: number;
  /** Buildings within this distance (m) get all their details. */
  buildingDetail: number;
  /** Trees nearer than this (m) are real meshes, further ones flat images. */
  treeLod: number;
  /** 0..1 probability of a tree per 10 m forest cell. */
  trees: number;
  /** Grass, flowers and crops per 10 m of road, and how far (m) they are visible. */
  plants: number;
  plantFade: [number, number];
  /** Distances (m) up to which the far landscape uses 50 m and 100 m facets. */
  farLod: [number, number];
  /** Width (px) of the sky photograph in video memory. */
  skyWidth: number;
  anisotropy: number;
  horizon: 'low' | 'high';
  /** Milliseconds per frame for building what comes next. */
  buildMs: number;
  precipitation: number;
}

export const QUALITY: Record<QualityPreset, QualityConfig> = {
  low: {
    pixelRatioMax: 1,
    minScale: 0.6,
    antialias: false,
    shadowMap: 1024,
    shadowStatic: true,
    groundRadius: 420,
    featureRadius: 1100,
    buildingDetail: 200,
    treeLod: 38,
    trees: 0.42,
    plants: 150,
    plantFade: [22, 38],
    farLod: [1300, 4000],
    skyWidth: 2048,
    anisotropy: 2,
    horizon: 'low',
    buildMs: 3,
    precipitation: 1200,
  },
  medium: {
    pixelRatioMax: 1.25,
    minScale: 0.7,
    antialias: true,
    shadowMap: 1024,
    shadowStatic: false,
    groundRadius: 600,
    featureRadius: 1700,
    buildingDetail: 300,
    treeLod: 65,
    trees: 0.55,
    plants: 320,
    plantFade: [35, 55],
    farLod: [2000, 6000],
    skyWidth: 4096,
    anisotropy: 4,
    horizon: 'high',
    buildMs: 4,
    precipitation: 2500,
  },
  high: {
    pixelRatioMax: 2,
    minScale: 0.75,
    antialias: true,
    shadowMap: 2048,
    shadowStatic: false,
    groundRadius: 850,
    featureRadius: 2600,
    buildingDetail: 420,
    treeLod: 95,
    trees: 0.7,
    plants: 600,
    plantFade: [55, 85],
    farLod: [3000, 9000],
    skyWidth: 4096,
    anisotropy: 8,
    horizon: 'high',
    buildMs: 5,
    precipitation: 5000,
  },
};

/**
 * Emergency gear below "low" for graphics chips that cannot even hold that: same world, without shadows, with fewer
 * plants and a shorter view of trees. Switched on by the governor and remembered on this computer.
 */
export function lite(q: QualityConfig): QualityConfig {
  return {
    ...q,
    minScale: 0.5,
    shadowMap: 0,
    groundRadius: 340,
    featureRadius: 750,
    treeLod: 24,
    trees: q.trees * 0.7,
    plants: Math.round(q.plants * 0.4),
    plantFade: [16, 28],
    buildMs: 2,
    precipitation: 500,
  };
}

/** Behind the rider only this much (m) stays loaded: enough for the camera, everything else is freed at once. */
export const KEEP_BEHIND_M = 90;
export const CHUNK_M = 100;
export const RECENTER_M = 20_000;

/** Window event fired (detail = new preset) when the FPS meter lowers the preset automatically. */
export const QUALITY_DOWNGRADE_EVENT = 'velostube:quality-downgrade';

export function downgrade(q: QualityPreset): QualityPreset | null {
  return q === 'high' ? 'medium' : q === 'medium' ? 'low' : null;
}
