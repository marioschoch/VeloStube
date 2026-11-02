import { useRide } from '@/store/ride';
import { getSession } from '@/ride/manager';
import { WorkoutPanel } from './WorkoutPanel';
import { World3D } from './World3D';

/** Central stage of the ride screen: 3D world or the minimal workout view without 3D (SPEC §7.2). */
export function RideStage() {
  const stage = useRide((s) => s.stage);
  const hasWorkout = useRide((s) => !!s.view?.workout);
  const hasRoute = !!getSession()?.course.route;
  if (stage === 'workout' || !hasRoute) {
    return (
      <div className="ride-stage workout-stage" data-testid="workout-stage">
        {hasWorkout && <WorkoutPanel large />}
      </div>
    );
  }
  return (
    <div className="ride-stage">
      <World3D />
    </div>
  );
}
