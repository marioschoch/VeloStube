import { bestAverage, mean } from '@/ride/metrics';
import type { FtpProposal, Lap, RideSample } from '@/ride/model';
import type { Workout } from './model';
import { FTP20_LABEL } from './runner';

/**
 * FTP proposals (SPEC §7.5):
 * - ramp test: FTP = 0.75 × best 1-min power,
 * - 20-min test: FTP = 0.95 × average power of the 20-min block.
 */
export function computeFtpProposal(workout: Workout, samples: RideSample[], laps: Lap[]): FtpProposal | null {
  const power = samples.map((s) => s.power);
  if (workout.special === 'ramp-test') {
    const best1 = bestAverage(power, 60);
    if (best1 <= 0) return null;
    return { kind: 'ramp-test', basisWatts: best1, proposedFtp: Math.round(0.75 * best1) };
  }
  if (workout.special === 'ftp20') {
    const lap = laps.find((l) => l.label === FTP20_LABEL);
    const avg =
      lap && lap.endEl - lap.startEl >= 19 * 60
        ? mean(samples.filter((s) => s.t >= lap.startT && s.t <= lap.endT).map((s) => s.power))
        : bestAverage(power, 1200);
    if (avg <= 0) return null;
    return { kind: 'ftp20', basisWatts: avg, proposedFtp: Math.round(0.95 * avg) };
  }
  return null;
}
