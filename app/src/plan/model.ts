export type PlanStatus = 'planned' | 'done' | 'skipped';

export interface PlannedRide {
  id: string;
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  workoutId: string;
  status: PlanStatus;
  /** Ride that fulfilled this plan (when done). */
  rideId?: string;
  updatedAt: number;
  deleted?: boolean;
}
