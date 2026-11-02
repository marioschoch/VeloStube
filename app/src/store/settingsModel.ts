import type { Language } from '@/ui/i18n';

export type VsStrategy = 'A' | 'B';
export type UploadPolicy = 'auto' | 'ask' | 'off';
export type QualityPreset = 'low' | 'medium' | 'high';
export type RideMode = 'erg' | 'sim' | 'vs';

/** Actions that controller buttons / keys can be mapped to (SPEC §5.1). */
export type ControlAction =
  'shiftUp' | 'shiftDown' | 'ergUp' | 'ergDown' | 'skip' | 'pause' | 'lap' | 'camera' | 'none';

export interface GearConfig {
  count: number;
  minRatio: number;
  maxRatio: number;
}

export interface DraftConfig {
  fullGapM: number;
  zeroGapM: number;
  maxReduction: number;
  multiBonus: number;
  cap: number;
}

export interface Settings {
  displayName: string;
  ftp: number;
  riderWeightKg: number;
  bikeWeightKg: number;
  cda: number;
  chainringTeeth: number;
  cogTeeth: number;
  wheelCircumferenceM: number;
  /** 0–100 % */
  trainerDifficultyPct: number;
  vsStrategy: VsStrategy;
  defaultFreeRideMode: RideMode;
  autoPause: boolean;
  uploadPolicy: UploadPolicy;
  quality: QualityPreset;
  language: Language;
  gears: GearConfig;
  draft: DraftConfig;
  /** Zwift Click module is experimental and behind this flag (SPEC §5.1). */
  clickEnabled: boolean;
  clickEncryptedHandshake: boolean;
  /** Button name (from the controller) → action. */
  buttonMapping: Record<string, ControlAction>;
  vsDebugOverlay: boolean;
  /** Rider color for avatar / multiplayer. */
  riderColor: string;
  updatedAt: number;
}

export const DEFAULT_SETTINGS: Settings = {
  displayName: '',
  ftp: 250,
  riderWeightKg: 75,
  bikeWeightKg: 9,
  cda: 0.32,
  chainringTeeth: 50,
  cogTeeth: 14,
  wheelCircumferenceM: 2.105,
  trainerDifficultyPct: 50,
  vsStrategy: 'A',
  defaultFreeRideMode: 'vs',
  autoPause: true,
  uploadPolicy: 'ask',
  quality: 'low',
  language: 'de',
  gears: { count: 24, minRatio: 0.75, maxRatio: 4.8 },
  draft: { fullGapM: 1.5, zeroGapM: 8, maxReduction: 0.3, multiBonus: 0.05, cap: 0.4 },
  clickEnabled: false,
  clickEncryptedHandshake: false,
  buttonMapping: {
    'click.plus': 'shiftUp',
    'click.minus': 'shiftDown',
  },
  vsDebugOverlay: false,
  riderColor: '#e63946',
  updatedAt: 0,
};

/** Merge stored (possibly older-schema) settings over defaults. */
export function normalizeSettings(stored: Partial<Settings> | undefined): Settings {
  const s = { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
  s.gears = { ...DEFAULT_SETTINGS.gears, ...(stored?.gears ?? {}) };
  s.draft = { ...DEFAULT_SETTINGS.draft, ...(stored?.draft ?? {}) };
  s.buttonMapping = { ...DEFAULT_SETTINGS.buttonMapping, ...(stored?.buttonMapping ?? {}) };
  s.trainerDifficultyPct = Math.min(100, Math.max(0, s.trainerDifficultyPct));
  return s;
}

/** Name to show for the local rider: the one set in settings, else the Strava account name. */
export function resolveDisplayName(local: string, accountName?: string | null): string {
  return local.trim() || accountName?.trim() || '';
}

export function totalMassKg(s: Pick<Settings, 'riderWeightKg' | 'bikeWeightKg'>): number {
  return s.riderWeightKg + s.bikeWeightKg;
}
