import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { launchRide } from '@/ride/launch';
import { useSettings } from '@/store/settings';
import { useDevices } from '@/store/devices';
import { useRide, type StageView } from '@/store/ride';
import type { RideMode } from '@/store/settingsModel';
import { listWorkouts } from '@/workouts/repo';
import { workoutStats } from '@/workouts/stats';
import { getCourse } from '@/routes/library';
import { fmtDuration, useT } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { WorkoutGraph } from '@/ui/components/WorkoutGraph';
import { RoutePicker } from '@/ui/components/RoutePicker';
import { PlayIcon } from '@/ui/components/Icons';

export function RideSetupPage() {
  const t = useT();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const settings = useSettings((s) => s.settings);
  const trainer = useDevices((s) => s.trainer);
  const { data: workouts } = useAsync(() => listWorkouts(), []);
  const [workoutId, setWorkoutId] = useState(params.get('workout') ?? '');
  const [routeId, setRouteId] = useState<string | null>(params.get('route'));
  const planId = params.get('plan') ?? undefined;
  const [mode, setMode] = useState<RideMode>(settings.defaultFreeRideMode);
  const [stage, setStage] = useState<StageView>('3d');
  const workout = (workouts ?? []).find((w) => w.id === workoutId) ?? null;

  useEffect(() => {
    if (workout) setMode('erg');
  }, [workout]);

  async function go() {
    const course = await getCourse(routeId);
    useRide.getState().setStage(stage);
    const opts: Parameters<typeof launchRide>[0] = { course, mode, workout };
    if (planId) opts.plannedId = planId;
    launchRide(opts);
    nav('/fahren/live');
  }

  return (
    <div className="grid">
      <h1>{t('ride.title')}</h1>
      {trainer.state !== 'connected' && <p className="notice warn">{t('ride.noTrainer')}</p>}
      <div className="grid cols-2">
        <div className="card grid">
          <h3>{t('ride.chooseRoute')}</h3>
          <RoutePicker value={routeId} onChange={setRouteId} />
        </div>
        <div className="card grid">
          <h3>{t('ride.chooseWorkout')}</h3>
          <select
            value={workoutId}
            onChange={(e) => setWorkoutId(e.target.value)}
            data-testid="setup-workout"
          >
            <option value="">{t('ride.noWorkout')}</option>
            {(workouts ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({fmtDuration(workoutStats(w.steps, settings.ftp).durationSec)})
              </option>
            ))}
          </select>
          {workout && <WorkoutGraph steps={workout.steps} ftp={settings.ftp} height={80} />}
          <label className="field">
            {t('ride.mode')}
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as RideMode)}
              data-testid="setup-mode"
            >
              <option value="vs">{t('mode.vs')}</option>
              <option value="sim">{t('mode.sim')}</option>
              <option value="erg">{t('mode.erg')}</option>
            </select>
          </label>
          <label className="field">
            Ansicht
            <select
              value={stage}
              onChange={(e) => setStage(e.target.value as StageView)}
              data-testid="setup-stage"
            >
              <option value="3d">{t('ride.view3d')}</option>
              <option value="workout">{t('ride.viewWorkout')}</option>
            </select>
          </label>
        </div>
      </div>
      <button className="go big" onClick={() => void go()} data-testid="setup-start">
        <PlayIcon />
        {t('ride.start')}
      </button>
    </div>
  );
}
