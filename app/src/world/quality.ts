import type { QualityPreset } from '@/store/settingsModel';

/** Quality presets (SPEC §9.5): draw distance, shadows, instance density. */
export interface QualityConfig {
  pixelRatioMax: number;
  antialias: boolean;
  /** Camera far plane / fog end (m). */
  drawDistance: number;
  fogNear: number;
  shadows: boolean;
  /** 0..1 multiplier for trees/props. */
  density: number;
  /** Lateral terrain resolution (m). */
  terrainStep: number;
  /** Along-route terrain resolution (m). */
  terrainAlong: number;
  /** Real-terrain routes: radius (m) of detailed 10 m terrain tiles with trees. */
  terrainRadius: number;
  /** Real-terrain routes: tree probability per 10 m forest cell. */
  forestDensity: number;
}

export const QUALITY: Record<QualityPreset, QualityConfig> = {
  low: {
    pixelRatioMax: 1,
    antialias: false,
    drawDistance: 1600,
    fogNear: 250,
    shadows: false,
    density: 0.6,
    terrainStep: 25,
    terrainAlong: 20,
    terrainRadius: 800,
    forestDensity: 0.28,
  },
  medium: {
    pixelRatioMax: 1.25,
    antialias: false,
    drawDistance: 2100,
    fogNear: 400,
    shadows: false,
    density: 0.85,
    terrainStep: 15,
    terrainAlong: 10,
    terrainRadius: 1200,
    forestDensity: 0.45,
  },
  high: {
    pixelRatioMax: 2,
    antialias: true,
    drawDistance: 2400,
    fogNear: 500,
    shadows: true,
    density: 1.2,
    terrainStep: 10,
    terrainAlong: 10,
    terrainRadius: 1600,
    forestDensity: 0.65,
  },
};

export const CHUNK_M = 500;
/** Chunks kept loaded around the rider: ±2 km (SPEC §9.1). */
export const LOAD_RADIUS_M = 2000;
export const RECENTER_M = 20_000;

/** Window event fired (detail = new preset) when the FPS meter lowers the preset automatically. */
export const QUALITY_DOWNGRADE_EVENT = 'velostube:quality-downgrade';

export function downgrade(q: QualityPreset): QualityPreset | null {
  return q === 'high' ? 'medium' : q === 'medium' ? 'low' : null;
}
