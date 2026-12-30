import type { Segment } from '@/workouts/flatten';
import { FTP20_LABEL } from '@/workouts/runner';
import { useRide } from '@/store/ride';
import { useSettings } from '@/store/settings';
import { getRunner } from '@/ride/launch';
import { getSession } from '@/ride/manager';
import { fmtDuration, useT } from '@/ui/i18n';
import { WorkoutGraph } from '@/ui/components/WorkoutGraph';
import { SkipIcon } from '@/ui/components/Icons';

/** Interval panel: current target, next interval, countdown, whole-workout graph + controls (SPEC §7.2). */
export function WorkoutPanel({ large = false }: { large?: boolean }) {
  const t = useT();
  const v = useRide((s) => s.view);
  const ftp = useSettings((s) => s.settings.ftp);
  const wv = v?.workout;
  const runner = getRunner();
  if (!v || !wv || !runner) return null;
  const seg = wv.segment;
  const nameOf = (s: Segment) =>
    s.label === FTP20_LABEL ? t('workout.ftp20') : (s.label ?? (s.kind === 'free' ? t('workout.free') : ''));
  const label = seg ? nameOf(seg) + (seg.rep ? ` ${seg.rep.n}/${seg.rep.of}` : '') : '';
  const nextLabel = wv.next ? nameOf(wv.next) : '–';
  return (
    <div className={`panel workout-panel ${large ? 'large' : ''}`} data-testid="workout-panel">
      <div className="spread">
        <strong className="workout-name">{v.workoutName}</strong>
        <span className="dim small">
          {fmtDuration(wv.elapsedSec)} / {fmtDuration(wv.totalSec)}
        </span>
      </div>
      {wv.done ? (
        <p className="notice" data-testid="workout-done">
          {t(wv.doneReason === 'ramp-cadence' ? 'workout.doneCadence' : 'workout.done')}
        </p>
      ) : (
        <div className="workout-now">
          <div className="metric">
            <span className="label">{t('ride.target')}</span>
            <span>
              <span className="value" data-testid="workout-target">
                {wv.targetW !== null ? wv.targetW : '—'}
              </span>
              {wv.targetW !== null && <span className="unit">W</span>}
            </span>
            {!v.workoutErg && wv.targetW !== null && (
              <span className="badge warn">{t('ride.ergOff')} – VS</span>
            )}
          </div>
          <div className="metric">
            <span className="label">{label || t('ride.interval')}</span>
            <span
              className={`value${wv.segmentRemainingSec <= 3 && v.status === 'running' ? ' final' : ''}`}
              data-testid="workout-countdown"
            >
              {fmtDuration(wv.segmentRemainingSec)}
            </span>
          </div>
          <div className="metric sm">
            <span className="label">{t('ride.next')}</span>
            <span className="small">
              {nextLabel}
              {wv.nextTargetW !== null ? ` · ${wv.nextTargetW} W` : ''}
            </span>
          </div>
        </div>
      )}
      <WorkoutGraph
        segments={runner.segments}
        ftp={ftp}
        height={large ? 160 : 70}
        elapsedSec={wv.elapsedSec}
        testId="workout-graph"
      />
      <div className="row" style={{ marginTop: 8 }}>
        <button onClick={() => runner.skip()} data-testid="workout-skip">
          <SkipIcon /> {t('action.skip')}
        </button>
        <button onClick={() => runner.extend()} data-testid="workout-extend">
          {t('ride.extend')}
        </button>
        <button onClick={() => runner.adjustIntensity(-1)}>−1 %</button>
        <span className="small">
          {t('ride.intensity')} {wv.intensityPct > 0 ? '+' : ''}
          {wv.intensityPct} %{wv.offsetW ? ` · ${wv.offsetW > 0 ? '+' : ''}${wv.offsetW} W` : ''}
        </span>
        <button onClick={() => runner.adjustIntensity(+1)}>+1 %</button>
        <button
          onClick={() => {
            const s = getSession();
            if (s) s.workoutErgEnabled = !s.workoutErgEnabled;
          }}
          data-testid="workout-erg-toggle"
        >
          {v.workoutErg ? t('ride.ergOn') : t('ride.ergOff')}
        </button>
      </div>
    </div>
  );
}
