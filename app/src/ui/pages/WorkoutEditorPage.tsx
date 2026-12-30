import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { deleteWorkout, duplicateWorkout, getWorkout, saveWorkout } from '@/workouts/repo';
import { targetWatts, type Step, type Target, type Workout } from '@/workouts/model';
import { workoutStats } from '@/workouts/stats';
import { toZwo } from '@/workouts/zwo';
import { useSettings } from '@/store/settings';
import { FTP20_LABEL } from '@/workouts/runner';
import { fmtDuration, fmtNumber, tr, useT } from '@/ui/i18n';
import { WorkoutGraph } from '@/ui/components/WorkoutGraph';
import { downloadBlob } from '@/ui/useAsync';

type BlockKind = 'warmup' | 'steady' | 'intervals' | 'cooldown' | 'free';

const ftp = (pct: number): Target => ({ type: 'ftp', pct });

function newBlock(kind: BlockKind): Step {
  switch (kind) {
    case 'warmup':
      return { kind: 'ramp', durationSec: 600, from: ftp(45), to: ftp(70), label: tr('block.name.warmup') };
    case 'cooldown':
      return { kind: 'ramp', durationSec: 300, from: ftp(60), to: ftp(40), label: tr('block.name.cooldown') };
    case 'steady':
      return { kind: 'steady', durationSec: 300, target: ftp(75) };
    case 'intervals':
      return {
        kind: 'repeat',
        times: 4,
        steps: [
          { kind: 'steady', durationSec: 240, target: ftp(105), label: tr('block.on') },
          { kind: 'steady', durationSec: 120, target: ftp(55), label: tr('block.off') },
        ],
      };
    case 'free':
      return { kind: 'free', durationSec: 600, label: tr('block.free') };
  }
}

function parseDuration(s: string): number | null {
  const m = /^(\d+)(?::(\d{1,2}))?$/.exec(s.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2] ?? 0);
}

function DurationInput({
  value,
  onChange,
  disabled,
  testId,
}: {
  value: number;
  onChange: (s: number) => void;
  disabled?: boolean;
  testId?: string;
}) {
  const [text, setText] = useState(fmtDuration(value));
  useEffect(() => setText(fmtDuration(value)), [value]);
  return (
    <input
      className="mono"
      style={{ width: 90 }}
      value={text}
      disabled={disabled}
      data-testid={testId}
      onChange={(e) => {
        setText(e.target.value);
        const s = parseDuration(e.target.value);
        if (s !== null && s > 0) onChange(s);
      }}
      title="mm:ss"
    />
  );
}

function TargetInput({
  value,
  onChange,
  disabled,
  ftpW,
  testId,
}: {
  value: Target;
  onChange: (t: Target) => void;
  disabled?: boolean;
  ftpW: number;
  testId?: string;
}) {
  const t = useT();
  const num = value.type === 'ftp' ? value.pct : value.w;
  return (
    <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
      <input
        type="number"
        style={{ width: 80 }}
        value={Math.round(num * 10) / 10}
        disabled={disabled}
        data-testid={testId}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (!Number.isFinite(n)) return;
          onChange(value.type === 'ftp' ? { type: 'ftp', pct: n } : { type: 'watts', w: n });
        }}
      />
      <select
        value={value.type}
        disabled={disabled}
        onChange={(e) => {
          const w = targetWatts(value, ftpW);
          onChange(
            e.target.value === 'ftp'
              ? { type: 'ftp', pct: Math.round((w / ftpW) * 100) }
              : { type: 'watts', w: Math.round(w) },
          );
        }}
      >
        <option value="ftp">{t('target.ftp')}</option>
        <option value="watts">{t('target.watts')}</option>
      </select>
    </span>
  );
}

export function WorkoutEditorPage() {
  const t = useT();
  const nav = useNavigate();
  const { id = '' } = useParams();
  const ftpW = useSettings((s) => s.settings.ftp);
  const [w, setW] = useState<Workout | null>(null);
  const [saved, setSaved] = useState(true);
  const dragIndex = useRef<number | null>(null);

  useEffect(() => {
    void getWorkout(id).then((x) => setW(x ?? null));
  }, [id]);

  useEffect(() => {
    if (!w || w.builtin || saved) return;
    const h = setTimeout(() => {
      void saveWorkout(w).then(() => setSaved(true));
    }, 300);
    return () => clearTimeout(h);
  }, [w, saved]);

  if (!w) return <p className="dim">{t('common.loading')}</p>;
  const ro = !!w.builtin;
  const stats = workoutStats(w.steps, ftpW);

  const update = (patch: Partial<Workout>) => {
    setW({ ...w, ...patch });
    setSaved(false);
  };
  const setStep = (i: number, s: Step) => update({ steps: w.steps.map((x, j) => (j === i ? s : x)) });
  const move = (from: number, to: number) => {
    if (to < 0 || to >= w.steps.length || from === to) return;
    const steps = [...w.steps];
    const [x] = steps.splice(from, 1);
    steps.splice(to, 0, x!);
    update({ steps });
  };

  return (
    <div className="grid" data-testid="workout-editor">
      <div className="spread">
        <input
          value={w.name}
          disabled={ro}
          onChange={(e) => update({ name: e.target.value })}
          style={{ fontSize: 24, fontWeight: 700, minWidth: 360 }}
          data-testid="workout-name"
        />
        <div className="row">
          <span className="dim small">{ro ? t('workouts.builtin') : saved ? t('settings.saved') : '…'}</span>
          <button
            onClick={async () => {
              const c = await duplicateWorkout(w);
              nav(`/workouts/${c.id}`);
            }}
            data-testid="workout-duplicate"
          >
            {t('common.duplicate')}
          </button>
          <button
            onClick={() =>
              downloadBlob(toZwo(w, ftpW), `${w.name.replace(/[^\w-]+/g, '_')}.zwo`, 'application/xml')
            }
            data-testid="workout-export"
          >
            {t('workouts.exportZwo')}
          </button>
          <Link
            className="btn primary"
            to={`/fahren?workout=${encodeURIComponent(w.id)}`}
            data-testid="workout-ride"
          >
            {t('ride.start')}
          </Link>
          {!ro && (
            <button
              className="danger"
              onClick={async () => {
                await deleteWorkout(w.id);
                nav('/workouts');
              }}
            >
              {t('common.delete')}
            </button>
          )}
        </div>
      </div>
      <textarea
        value={w.description ?? ''}
        disabled={ro}
        placeholder={t('workouts.description')}
        onChange={(e) => update({ description: e.target.value })}
        rows={2}
      />

      <div className="card">
        <div className="spread">
          <span>
            {t('workouts.duration')}{' '}
            <strong data-testid="editor-duration">{fmtDuration(stats.durationSec)}</strong> ·{' '}
            {t('workouts.tss')} <strong data-testid="editor-tss">{Math.round(stats.tss)}</strong> ·{' '}
            {t('workouts.if')} <strong>{fmtNumber(stats.if, 2)}</strong>
          </span>
          <span className="dim small">FTP {ftpW} W</span>
        </div>
        <WorkoutGraph steps={w.steps} ftp={ftpW} height={150} testId="editor-graph" />
      </div>

      {!ro && (
        <div className="row" data-testid="block-palette">
          {(['warmup', 'steady', 'intervals', 'cooldown', 'free'] as BlockKind[]).map((k) => (
            <button
              key={k}
              onClick={() => update({ steps: [...w.steps, newBlock(k)] })}
              data-testid={`add-${k}`}
            >
              +{' '}
              {t(
                k === 'warmup'
                  ? 'block.warmup'
                  : k === 'cooldown'
                    ? 'block.cooldown'
                    : k === 'intervals'
                      ? 'block.intervals'
                      : k === 'free'
                        ? 'block.free'
                        : 'block.steady',
              )}
            </button>
          ))}
        </div>
      )}

      <div className="grid" style={{ gap: 8 }}>
        {w.steps.map((s, i) => (
          <div
            key={i}
            className="card row"
            draggable={!ro}
            onDragStart={() => (dragIndex.current = i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragIndex.current !== null) move(dragIndex.current, i);
              dragIndex.current = null;
            }}
            style={{ padding: 12, cursor: ro ? 'default' : 'grab' }}
            data-testid={`block-${i}`}
          >
            {!ro && (
              <span className="dim" title={t('block.moveHint')}>
                ⠿
              </span>
            )}
            <strong style={{ minWidth: 120 }}>
              {s.kind === 'steady'
                ? t('block.steady')
                : s.kind === 'ramp'
                  ? t('block.ramp')
                  : s.kind === 'repeat'
                    ? t('block.intervals')
                    : t('block.free')}
            </strong>
            {s.kind === 'steady' && (
              <>
                <DurationInput
                  value={s.durationSec}
                  disabled={ro}
                  onChange={(d) => setStep(i, { ...s, durationSec: d })}
                  testId={`dur-${i}`}
                />
                <TargetInput
                  value={s.target}
                  disabled={ro}
                  ftpW={ftpW}
                  onChange={(tg) => setStep(i, { ...s, target: tg })}
                  testId={`target-${i}`}
                />
                <input
                  type="number"
                  placeholder={t('block.cadence')}
                  style={{ width: 110 }}
                  value={s.cadence ?? ''}
                  disabled={ro}
                  onChange={(e) => {
                    const c = Number(e.target.value);
                    const next = { ...s };
                    if (c > 0) next.cadence = c;
                    else delete next.cadence;
                    setStep(i, next);
                  }}
                />
              </>
            )}
            {s.kind === 'ramp' && (
              <>
                <DurationInput
                  value={s.durationSec}
                  disabled={ro}
                  onChange={(d) => setStep(i, { ...s, durationSec: d })}
                  testId={`dur-${i}`}
                />
                <span className="small dim">{t('block.from')}</span>
                <TargetInput
                  value={s.from}
                  disabled={ro}
                  ftpW={ftpW}
                  onChange={(tg) => setStep(i, { ...s, from: tg })}
                />
                <span className="small dim">{t('block.to')}</span>
                <TargetInput
                  value={s.to}
                  disabled={ro}
                  ftpW={ftpW}
                  onChange={(tg) => setStep(i, { ...s, to: tg })}
                />
              </>
            )}
            {s.kind === 'free' && (
              <DurationInput
                value={s.durationSec}
                disabled={ro}
                onChange={(d) => setStep(i, { ...s, durationSec: d })}
                testId={`dur-${i}`}
              />
            )}
            {s.kind === 'repeat' &&
            s.steps.length === 2 &&
            s.steps[0]!.kind === 'steady' &&
            s.steps[1]!.kind === 'steady' ? (
              (() => {
                const on = s.steps[0] as Extract<Step, { kind: 'steady' }>;
                const off = s.steps[1] as Extract<Step, { kind: 'steady' }>;
                const setRep = (onS: typeof on, offS: typeof off, times = s.times) =>
                  setStep(i, { ...s, times, steps: [onS, offS] });
                return (
                  <>
                    <input
                      type="number"
                      style={{ width: 64 }}
                      min={1}
                      value={s.times}
                      disabled={ro}
                      onChange={(e) => setRep(on, off, Math.max(1, Number(e.target.value)))}
                    />
                    <span className="small dim">× {t('block.on')}</span>
                    <DurationInput
                      value={on.durationSec}
                      disabled={ro}
                      onChange={(d) => setRep({ ...on, durationSec: d }, off)}
                    />
                    <TargetInput
                      value={on.target}
                      disabled={ro}
                      ftpW={ftpW}
                      onChange={(tg) => setRep({ ...on, target: tg }, off)}
                    />
                    <span className="small dim">{t('block.off')}</span>
                    <DurationInput
                      value={off.durationSec}
                      disabled={ro}
                      onChange={(d) => setRep(on, { ...off, durationSec: d })}
                    />
                    <TargetInput
                      value={off.target}
                      disabled={ro}
                      ftpW={ftpW}
                      onChange={(tg) => setRep(on, { ...off, target: tg })}
                    />
                  </>
                );
              })()
            ) : s.kind === 'repeat' ? (
              <span className="dim small">{t('block.count', { times: s.times, n: s.steps.length })}</span>
            ) : null}
            {s.kind !== 'repeat' && (
              <input
                placeholder={t('block.label')}
                style={{ width: 140 }}
                value={ro && s.label === FTP20_LABEL ? t('workout.ftp20') : (s.label ?? '')}
                disabled={ro}
                onChange={(e) => setStep(i, { ...s, label: e.target.value })}
              />
            )}
            {!ro && (
              <span className="row" style={{ marginLeft: 'auto', gap: 4 }}>
                <button className="ghost" onClick={() => move(i, i - 1)} aria-label={t('block.up')}>
                  ↑
                </button>
                <button className="ghost" onClick={() => move(i, i + 1)} aria-label={t('block.down')}>
                  ↓
                </button>
                <button
                  className="ghost"
                  onClick={() =>
                    update({
                      steps: [...w.steps.slice(0, i + 1), structuredClone(s), ...w.steps.slice(i + 1)],
                    })
                  }
                  aria-label={t('block.duplicate')}
                >
                  {t('block.copy')}
                </button>
                <button
                  className="ghost"
                  onClick={() => update({ steps: w.steps.filter((_, j) => j !== i) })}
                  data-testid={`del-${i}`}
                  aria-label={t('block.delete')}
                >
                  {t('common.delete')}
                </button>
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
