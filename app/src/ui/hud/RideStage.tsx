import { useRide } from '@/store/ride';
import { WorkoutPanel } from './WorkoutPanel';

/** Central stage of the ride screen: 3D world (P4) or the minimal workout view (SPEC §7.2). */
export function RideStage() {
  const stage = useRide((s) => s.stage);
  const hasWorkout = useRide((s) => !!s.view?.workout);
  if (stage === 'workout' || !hasWorkout) {
    return (
      <div className="ride-stage workout-stage" data-testid="workout-stage">
        {hasWorkout && <WorkoutPanel large />}
      </div>
    );
  }
  return <div className="ride-stage" />;
}
