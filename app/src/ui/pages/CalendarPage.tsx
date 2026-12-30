import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  addDays,
  listPlans,
  localDate,
  movePlan,
  parseLocalDate,
  planWorkout,
  removePlan,
  setPlanStatus,
  weekStart,
} from '@/plan/repo';
import type { PlannedRide } from '@/plan/model';
import { listWorkouts } from '@/workouts/repo';
import type { Workout } from '@/workouts/model';
import { workoutStats } from '@/workouts/stats';
import { useSettings } from '@/store/settings';
import { fmtDuration, useLanguage, useT } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { PlayIcon } from '@/ui/components/Icons';

type ViewKind = 'week' | 'month';

export function CalendarPage() {
  const t = useT();
  const lang = useLanguage();
  const nav = useNavigate();
  const ftp = useSettings((s) => s.settings.ftp);
  const [kind, setKind] = useState<ViewKind>('week');
  const [anchor, setAnchor] = useState(localDate());
  const today = localDate();

  const days = useMemo(() => {
    if (kind === 'week') {
      const start = weekStart(anchor);
      return Array.from({ length: 7 }, (_, i) => addDays(start, i));
    }
    const d = parseLocalDate(anchor);
    const first = localDate(new Date(d.getFullYear(), d.getMonth(), 1));
    const start = weekStart(first);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [kind, anchor]);

  const { data: workouts } = useAsync(() => listWorkouts(), []);
  const { data: plans, reload } = useAsync(
    () => listPlans(days[0]!, days[days.length - 1]!),
    [days[0], days[days.length - 1]],
  );
  const byId = useMemo(() => new Map((workouts ?? []).map((w) => [w.id, w])), [workouts]);
  const weekdays = t('weekday.short').split(',');
  const month = parseLocalDate(anchor).getMonth();

  async function onDrop(date: string, data: string) {
    if (data.startsWith('plan:')) await movePlan(data.slice(5), date);
    else if (data.startsWith('workout:')) await planWorkout(date, data.slice(8));
    reload();
  }

  const shift = (dir: number) => {
    if (kind === 'week') setAnchor(addDays(anchor, dir * 7));
    else {
      const d = parseLocalDate(anchor);
      setAnchor(localDate(new Date(d.getFullYear(), d.getMonth() + dir, 1)));
    }
  };

  return (
    <div className="grid">
      <div className="spread">
        <h1>{t('calendar.title')}</h1>
        <div className="row">
          <button onClick={() => shift(-1)}>←</button>
          <button onClick={() => setAnchor(localDate())}>{t('calendar.today')}</button>
          <button onClick={() => shift(1)}>→</button>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as ViewKind)}
            data-testid="calendar-kind"
          >
            <option value="week">{t('calendar.week')}</option>
            <option value="month">{t('calendar.month')}</option>
          </select>
        </div>
      </div>
      <p className="dim small">{t('calendar.dragHint')}</p>
      <div className="calendar-layout">
        <div className="card calendar-palette" data-testid="calendar-palette">
          {(workouts ?? []).map((w) => (
            <div
              key={w.id}
              className="palette-item"
              draggable
              onDragStart={(e) => e.dataTransfer.setData('text/plain', `workout:${w.id}`)}
              data-testid={`palette-${w.id}`}
            >
              <strong>{w.name}</strong>
              <span className="dim small"> · {fmtDuration(workoutStats(w.steps, ftp).durationSec)}</span>
            </div>
          ))}
        </div>
        <div className={`calendar-grid ${kind}`}>
          {weekdays.map((d) => (
            <div key={d} className="calendar-head dim small">
              {d}
            </div>
          ))}
          {days.map((date) => {
            const items = (plans ?? []).filter((p) => p.date === date);
            const dd = parseLocalDate(date);
            return (
              <div
                key={date}
                className={`calendar-day ${date === today ? 'today' : ''} ${kind === 'month' && dd.getMonth() !== month ? 'other' : ''}`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void onDrop(date, e.dataTransfer.getData('text/plain'));
                }}
                data-testid={`day-${date}`}
              >
                <div className="small dim">{lang === 'en' ? dd.getDate() : `${dd.getDate()}.`}</div>
                {items.map((p) => (
                  <PlanItem
                    key={p.id}
                    plan={p}
                    workout={byId.get(p.workoutId)}
                    onChanged={reload}
                    onStart={() =>
                      nav(
                        `/fahren?workout=${encodeURIComponent(p.workoutId)}&plan=${encodeURIComponent(p.id)}`,
                      )
                    }
                  />
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PlanItem({
  plan,
  workout,
  onChanged,
  onStart,
}: {
  plan: PlannedRide;
  workout?: Workout;
  onChanged: () => void;
  onStart: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div
      className={`plan-item ${plan.status}`}
      draggable
      onDragStart={(e) => e.dataTransfer.setData('text/plain', `plan:${plan.id}`)}
      onClick={() => setOpen((o) => !o)}
      data-testid={`plan-${plan.id}`}
      data-status={plan.status}
    >
      <span>
        {workout?.name ?? '?'}
        {plan.status === 'done' ? ' · erledigt' : plan.status === 'skipped' ? ' · ausgelassen' : ''}
      </span>
      {open && (
        <div className="grid" style={{ gap: 4, marginTop: 6 }} onClick={(e) => e.stopPropagation()}>
          {plan.status === 'planned' && (
            <button className="go" onClick={onStart}>
              <PlayIcon />
              {t('common.start')}
            </button>
          )}
          {plan.rideId && <Link to={`/fahrten/${plan.rideId}`}>→ {t('nav.rides')}</Link>}
          {plan.status !== 'done' && (
            <button onClick={async () => (await setPlanStatus(plan.id, 'done'), onChanged())}>
              {t('calendar.markDone')}
            </button>
          )}
          {plan.status !== 'skipped' && (
            <button onClick={async () => (await setPlanStatus(plan.id, 'skipped'), onChanged())}>
              {t('calendar.markSkipped')}
            </button>
          )}
          {plan.status !== 'planned' && (
            <button onClick={async () => (await setPlanStatus(plan.id, 'planned'), onChanged())}>
              {t('calendar.planned')}
            </button>
          )}
          <button className="danger" onClick={async () => (await removePlan(plan.id), onChanged())}>
            {t('calendar.remove')}
          </button>
        </div>
      )}
    </div>
  );
}
