/** Workout model (SPEC §7.1). */
export type Target = { type: 'ftp'; pct: number } | { type: 'watts'; w: number };

export type Step =
  | { kind: 'steady'; durationSec: number; target: Target; cadence?: number; label?: string }
  | { kind: 'ramp'; durationSec: number; from: Target; to: Target; label?: string }
  | { kind: 'repeat'; times: number; steps: Step[] }
  | { kind: 'free'; durationSec: number; label?: string };

export type WorkoutSpecial =
  /** Ramp test: open-ended steps, ends when cadence < 50 for 5 s. FTP = 0.75 × best 1-min. */
  | 'ramp-test'
  /** 20-min test: the 20' block is ridden in VS mode. FTP = 0.95 × 20-min avg. */
  | 'ftp20';

export interface Workout {
  id: string;
  name: string;
  description?: string;
  tags: string[];
  steps: Step[];
  updatedAt: number;
  /** Built-in templates are read-only (duplicate to edit). */
  builtin?: boolean;
  special?: WorkoutSpecial;
  deleted?: boolean;
}

export function targetWatts(t: Target, ftp: number): number {
  return t.type === 'ftp' ? (t.pct / 100) * ftp : t.w;
}

export function newId(prefix = ''): string {
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return prefix ? `${prefix}-${rnd}` : rnd;
}
