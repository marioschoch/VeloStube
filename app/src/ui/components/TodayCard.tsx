import { useNavigate } from 'react-router';
import { localDate, plansForDay } from '@/plan/repo';
import { getWorkout } from '@/workouts/repo';
import { workoutStats } from '@/workouts/stats';
import { launchRide } from '@/ride/launch';
import { useSettings } from '@/store/settings';
import { useRide } from '@/store/ride';
import { fmtDuration, useT } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { WorkoutGraph } from './WorkoutGraph';
import { defaultCourse } from '@/routes/library';

/** Home page: today's planned workout with a one-click start (SPEC §7.4). */
export function TodayCard() {
  const t = useT();
  const nav = useNavigate();
  const ftp = useSettings((s) => s.settings.ftp);
  const { data } = useAsync(async () => {
    const plans = (await plansForDay(localDate())).filter((p) => p.status === 'planned');
    const items = [];
    for (const p of plans) {
      const w = await getWorkout(p.workoutId);
      if (w) items.push({ plan: p, workout: w });
    }
    return items;
  }, []);

  return (
    <div className="card" data-testid="today-card">
      <h3>{t('home.today')}</h3>
      {!data || data.length === 0 ? (
        <p className="dim">{t('home.noToday')}</p>
      ) : (
        data.map(({ plan, workout }) => (
          <div key={plan.id} className="grid" style={{ gap: 8 }}>
            <div className="spread">
              <strong style={{ fontSize: 22 }}>{workout.name}</strong>
              <span className="dim">{fmtDuration(workoutStats(workout.steps, ftp).durationSec)}</span>
            </div>
            <WorkoutGraph steps={workout.steps} ftp={ftp} height={70} />
            <button
              className="primary big"
              onClick={async () => {
                const course = await defaultCourse();
                useRide.getState().setStage('3d');
                launchRide({ workout, plannedId: plan.id, mode: 'erg', course });
                nav('/fahren/live');
              }}
              data-testid="today-start"
            >
              {t('home.startToday')}
            </button>
          </div>
        ))
      )}
    </div>
  );
}
