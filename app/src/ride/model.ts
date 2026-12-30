import type { RideMode } from '@/store/settingsModel';

/** One recorder sample (1 Hz). SPEC §10.1. */
export interface RideSample {
  /** Unix ms. */
  t: number;
  /** Elapsed moving seconds since start. */
  el: number;
  power: number;
  cadence: number;
  hr: number;
  /** Game speed m/s. */
  speed: number;
  /** Total distance m. */
  dist: number;
  alt: number;
  lat: number;
  lon: number;
  grade: number;
  gear: number;
  mode: RideMode;
  /** VS debug: grade sent to trainer (%), required power (W). */
  gSend?: number;
  pReq?: number;
  /** ERG target in effect (W). */
  target?: number;
  draft?: number;
}

export interface Lap {
  startT: number;
  endT: number;
  startDist: number;
  endDist: number;
  /** Elapsed moving seconds at start/end. */
  startEl: number;
  endEl: number;
  trigger: 'manual' | 'interval' | 'route' | 'session_end';
  label?: string;
}

export interface RideSummary {
  durationSec: number;
  elapsedSec: number;
  distanceM: number;
  elevationGainM: number;
  avgPower: number;
  maxPower: number;
  np: number;
  if: number;
  tss: number;
  avgHr: number;
  maxHr: number;
  avgCadence: number;
  kj: number;
  ftp: number;
  /** Seconds in Coggan zones 1..7. */
  zones: number[];
  /** Best average power for 5 s, 1 min, 5 min, 20 min. */
  bests: { sec: number; watts: number }[];
}

export interface FtpProposal {
  kind: 'ramp-test' | 'ftp20';
  proposedFtp: number;
  basisWatts: number;
  /** FTP before the test (the new one is applied automatically). */
  previousFtp?: number;
  accepted?: boolean;
}

export type StravaStatus =
  | { state: 'none' }
  | { state: 'uploading'; uploadId?: number }
  /** `photos`: pictures of the ride that Strava took along with the upload. */
  | { state: 'done'; activityId: number; photos?: number }
  | { state: 'error'; message: string };

export interface RideRecord {
  id: string;
  name: string;
  startedAt: number;
  endedAt: number;
  routeId?: string;
  routeName?: string;
  workoutId?: string;
  workoutName?: string;
  plannedId?: string;
  laps: Lap[];
  summary: RideSummary;
  ftpProposal?: FtpProposal;
  /** An FTP test workout that was ended before it counted (FTP unchanged). */
  ftpTestIncomplete?: boolean;
  strava: StravaStatus;
  updatedAt: number;
  deleted?: boolean;
  remoteKey?: string;
}

/** Crash-recovery snapshot of an unfinished ride (SPEC §10.1). */
export interface ActiveRideSnapshot {
  key: 'active';
  rideId: string;
  startedAt: number;
  savedAt: number;
  routeId?: string;
  workoutId?: string;
  plannedId?: string;
  samples: RideSample[];
  laps: Lap[];
  /** Workout runner position (s) for resume. */
  workoutElapsedSec?: number;
  distanceM: number;
  lap: number;
}
