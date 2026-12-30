import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { launchRide } from '@/ride/launch';
import { usableMode } from '@/ride/mode';
import { useSettings } from '@/store/settings';
import { useDevices } from '@/store/devices';
import { useRide, type StageView } from '@/store/ride';
import type { RideMode } from '@/store/settingsModel';
import { listWorkouts } from '@/workouts/repo';
import { workoutStats } from '@/workouts/stats';
import { DEFAULT_ROUTE_ID, getCourse, listRoutes } from '@/routes/library';
import { fmtDuration, useT } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { WorkoutGraph } from '@/ui/components/WorkoutGraph';
import { RoutePicker } from '@/ui/components/RoutePicker';
import { PlayIcon } from '@/ui/components/Icons';
import { pictureOf } from '@/ui/site/pictures';
import { factsOf } from '@/ui/site/profile';
import { ProfileEdge } from '@/ui/site/ProfileEdge';
import { RouteFactsRow } from '@/ui/site/RouteStage';

export function RideSetupPage() {
  const t = useT();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const settings = useSettings((s) => s.settings);
  const trainer = useDevices((s) => s.trainer);
  const click = useDevices((s) => s.click);
  const { data: workouts } = useAsync(() => listWorkouts(), []);
  const [workoutId, setWorkoutId] = useState(params.get('workout') ?? '');
  const [routeId, setRouteId] = useState<string | null>(params.get('route'));
  const { data: routes } = useAsync(() => listRoutes(), []);
  const facts = useMemo(() => {
    const route = routes?.find((r) => r.id === (routeId ?? DEFAULT_ROUTE_ID));
    return route && factsOf(route);
  }, [routes, routeId]);
  const planId = params.get('plan') ?? undefined;
  /** Mode picked by hand; until then the default applies (ERG with a workout). */
  const [picked, setPicked] = useState<RideMode | null>(null);
  const [stage, setStage] = useState<StageView>('3d');
  const workout = (workouts ?? []).find((w) => w.id === workoutId) ?? null;

  const mode = usableMode(picked ?? (workout ? 'erg' : settings.freeRideMode), click);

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
      <div className="setup">
        <div>
          <div className="setup-picture">
            {facts && (
              <>
                <img src={pictureOf(facts.id).large} alt="" />
                <ProfileEdge profile={facts.profile} />
              </>
            )}
          </div>
          {facts && <RouteFactsRow route={facts} />}
        </div>
        <div className="setup-form">
          <label className="field">
            {t('ride.chooseRoute')}
            <RoutePicker value={routeId} onChange={setRouteId} profile={false} />
          </label>
          <label className="field">
            {t('ride.chooseWorkout')}
            <select
              value={workoutId}
              onChange={(e) => {
                setWorkoutId(e.target.value);
                setPicked(null);
              }}
              data-testid="setup-workout"
            >
              <option value="">{t('ride.noWorkout')}</option>
              {(workouts ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({fmtDuration(workoutStats(w.steps, settings.ftp).durationSec)})
                </option>
              ))}
            </select>
          </label>
          {workout && <WorkoutGraph steps={workout.steps} ftp={settings.ftp} height={80} />}
          <label className="field">
            {t('ride.mode')}
            <select
              value={mode}
              onChange={(e) => setPicked(e.target.value as RideMode)}
              data-testid="setup-mode"
            >
              <option value="sim">{t('mode.sim')}</option>
              <option value="vs" disabled={click.state !== 'connected'}>
                {t(click.state === 'connected' ? 'mode.vs' : 'mode.vsClick')}
              </option>
              <option value="erg">{t('mode.erg')}</option>
            </select>
          </label>
          <label className="field">
            {t('ride.view')}
            <select
              value={stage}
              onChange={(e) => setStage(e.target.value as StageView)}
              data-testid="setup-stage"
            >
              <option value="3d">{t('ride.view3d')}</option>
              <option value="workout">{t('ride.viewWorkout')}</option>
            </select>
          </label>
          <button className="go big" onClick={() => void go()} data-testid="setup-start">
            <PlayIcon />
            {t('ride.start')}
          </button>
        </div>
      </div>
    </div>
  );
}
