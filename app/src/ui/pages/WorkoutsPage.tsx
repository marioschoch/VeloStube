import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { listWorkouts, saveWorkout } from '@/workouts/repo';
import { parseZwo } from '@/workouts/zwo';
import { workoutStats } from '@/workouts/stats';
import { newId } from '@/workouts/model';
import { useSettings } from '@/store/settings';
import { fmtDuration, fmtNumber, useT } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { WorkoutGraph } from '@/ui/components/WorkoutGraph';

export function WorkoutsPage() {
  const t = useT();
  const nav = useNavigate();
  const ftp = useSettings((s) => s.settings.ftp);
  const { data: workouts, reload } = useAsync(() => listWorkouts(), []);
  const fileRef = useRef<HTMLInputElement>(null);
  const [warning, setWarning] = useState<string | null>(null);

  async function importFiles(files: FileList | null) {
    if (!files) return;
    const warnings: string[] = [];
    for (const f of Array.from(files)) {
      try {
        const r = parseZwo(await f.text());
        await saveWorkout(r.workout);
        if (r.unsupported.length)
          warnings.push(`${f.name}: ${t('workouts.unsupported', { list: r.unsupported.join(', ') })}`);
      } catch (err) {
        warnings.push(`${f.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setWarning(warnings.length ? warnings.join('\n') : null);
    reload();
  }

  return (
    <div className="grid">
      <div className="spread">
        <h1>{t('workouts.title')}</h1>
        <div className="row">
          <button
            className="primary"
            onClick={async () => {
              const w = await saveWorkout({
                id: newId('wo'),
                name: t('workouts.new'),
                tags: [],
                steps: [],
                updatedAt: Date.now(),
              });
              nav(`/workouts/${w.id}`);
            }}
            data-testid="workout-new"
          >
            {t('workouts.new')}
          </button>
          <button onClick={() => fileRef.current?.click()}>{t('workouts.importZwo')}</button>
          <input
            ref={fileRef}
            type="file"
            accept=".zwo,application/xml,text/xml"
            multiple
            hidden
            onChange={(e) => void importFiles(e.target.files)}
            data-testid="zwo-input"
          />
        </div>
      </div>
      {warning && (
        <p className="notice warn" style={{ whiteSpace: 'pre-line' }} data-testid="zwo-warning">
          {warning}
        </p>
      )}
      <div className="grid cols-3">
        {(workouts ?? []).map((w) => {
          const st = workoutStats(w.steps, ftp);
          return (
            <Link
              key={w.id}
              to={`/workouts/${w.id}`}
              className="card"
              style={{ textDecoration: 'none', color: 'inherit' }}
              data-testid={`workout-card-${w.id}`}
            >
              <div className="spread">
                <strong>{w.name}</strong>
                {w.builtin && <span className="badge">{t('workouts.builtin')}</span>}
              </div>
              <p className="dim small">
                {fmtDuration(st.durationSec)} · {t('workouts.tss')} {Math.round(st.tss)} · {t('workouts.if')}{' '}
                {fmtNumber(st.if, 2)}
              </p>
              <WorkoutGraph steps={w.steps} ftp={ftp} height={60} />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
