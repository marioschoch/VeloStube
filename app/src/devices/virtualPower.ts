/**
 * Power estimate for a classic trainer without electronics, from the wheel speed alone: the published curve of the
 * Kurt Kinetic fluid unit, P = 5.24482·v + 0.01968·v³ (v in mph). Other trainers brake more or less, but
 * consistently, so efforts stay comparable on the same trainer.
 */
export function estimatePowerW(speedKmh: number): number {
  const mph = Math.max(0, speedKmh) / 1.609344;
  return Math.round(Math.min(2000, 5.24482 * mph + 0.01968 * mph ** 3));
}
