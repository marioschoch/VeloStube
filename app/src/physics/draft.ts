/**
 * Draft model (SPEC §9.4): riders ahead on the same route (and lap) with gap g (route distance):
 * full 0.30 at g ≤ 1.5 m, linear to 0 at 8 m; several riders ahead → max + 0.05 bonus, capped at 0.40.
 */
import type { DraftConfig } from '@/store/settingsModel';

export function draftForGap(gapM: number, cfg: DraftConfig): number {
  if (gapM <= 0 || gapM >= cfg.zeroGapM) return 0;
  if (gapM <= cfg.fullGapM) return cfg.maxReduction;
  return (cfg.maxReduction * (cfg.zeroGapM - gapM)) / (cfg.zeroGapM - cfg.fullGapM);
}

/** gaps: distances (m) to riders ahead (positive = ahead). */
export function draftReduction(gaps: number[], cfg: DraftConfig): number {
  const effects = gaps.map((g) => draftForGap(g, cfg)).filter((x) => x > 0);
  if (effects.length === 0) return 0;
  const max = Math.max(...effects);
  const total = effects.length > 1 ? max + cfg.multiBonus : max;
  return Math.min(cfg.cap, total);
}
