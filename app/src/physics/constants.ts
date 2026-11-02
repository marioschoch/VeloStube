export const G = 9.80665;
export const ETA = 0.98;
export const DEFAULT_CRR = 0.004;
export const DEFAULT_CDA = 0.32;
export const PHYSICS_HZ = 20;

/** Air density at altitude h (m): ρ = 1.225·exp(−h/8500). */
export function airDensity(altitudeM: number): number {
  return 1.225 * Math.exp(-altitudeM / 8500);
}

/** Grade in percent → road angle θ (rad). */
export function gradeToAngle(gradePct: number): number {
  return Math.atan(gradePct / 100);
}
