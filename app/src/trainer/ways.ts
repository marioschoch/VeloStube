import type { TrainerCaps } from './types';

/** What is sent to the brake. */
export type Way = 'erg' | 'sim' | 'level';
/** Setting "trainer control": automatic, or only this way. */
export type ControlPreference = 'auto' | Way;

/** Best way to carry out a wanted power ('erg') or slope ('sim'); null when the brake can't be controlled. */
export function pickWay(
  want: 'erg' | 'sim',
  caps: TrainerCaps,
  preference: ControlPreference = 'auto',
): Way | null {
  if (preference !== 'auto' && caps[preference]) return preference;
  const order: Way[] = want === 'erg' ? ['erg', 'level', 'sim'] : ['sim', 'erg', 'level'];
  return order.find((w) => caps[w]) ?? null;
}

/** Spin bikes (resistance only) have no gears and report an invented speed. */
export function isSpeedTrusted(caps: TrainerCaps): boolean {
  return caps.erg || caps.sim;
}
