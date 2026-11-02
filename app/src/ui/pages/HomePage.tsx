import { Link, useNavigate } from 'react-router';
import { db } from '@/db/db';
import { discardRecovered, getRecoverable, saveRecovered } from '@/ride/manager';
import { resumeRide } from '@/ride/launch';
import { getCourse } from '@/routes/library';
import { useSettings } from '@/store/settings';
import { useAccount } from '@/store/account';
import { resolveDisplayName } from '@/store/settingsModel';
import { fmtDuration, fmtNumber, useT } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { TodayCard } from '@/ui/components/TodayCard';
import { FirstStepsCard } from '@/ui/components/FirstStepsCard';

export function HomePage() {
  const t = useT();
  const nav = useNavigate();
  const localName = useSettings((s) => s.settings.displayName);
  const accountName = useAccount((s) => s.me?.name);
  const name = resolveDisplayName(localName, accountName);
  const { data: recoverable, reload } = useAsync(() => getRecoverable(), []);
  const { data: rides } = useAsync(
    async () =>
      (await db.rides.orderBy('startedAt').reverse().limit(8).toArray())
        .filter((r) => !r.deleted)
        .slice(0, 5),
    [],
  );

  return (
    <div className="grid">
      <h1>{t('home.title', { name: name ? ` ${name}` : '' })}</h1>
      {recoverable && (
        <div className="notice warn spread" data-testid="recovery-banner">
          <span>
            {t('home.recover')} ({fmtDuration(recoverable.samples.length)},{' '}
            {new Date(recoverable.startedAt).toLocaleString('de-CH')})
          </span>
          <div className="row">
            <button
              className="primary"
              onClick={async () => {
                await resumeRide(recoverable, await getCourse(recoverable.routeId));
                nav('/fahren/live');
              }}
              data-testid="recovery-resume"
            >
              {t('home.recoverResume')}
            </button>
            <button
              onClick={async () => {
                const r = await saveRecovered(recoverable);
                nav(`/fahrten/${r.id}`);
              }}
              data-testid="recovery-save"
            >
              {t('home.recoverSave')}
            </button>
            <button
              className="ghost"
              onClick={async () => {
                await discardRecovered();
                reload();
              }}
            >
              {t('home.recoverDiscard')}
            </button>
          </div>
        </div>
      )}
      {rides && <FirstStepsCard hasRides={rides.length > 0} />}
      <TodayCard />
      <div className="card">
        <h3>{t('home.quick')}</h3>
        <div className="row">
          <Link className="btn primary big" to="/fahren" data-testid="quick-free">
            {t('home.freeRide')}
          </Link>
          <Link className="btn big" to="/workouts">
            {t('home.workout')}
          </Link>
          <Link className="btn big" to="/gruppenfahrt">
            {t('home.group')}
          </Link>
        </div>
      </div>
      <div className="card">
        <h3>{t('home.lastRides')}</h3>
        {!rides || rides.length === 0 ? (
          <p className="dim">{t('home.noRides')}</p>
        ) : (
          <table className="list">
            <tbody>
              {rides.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => nav(`/fahrten/${r.id}`)}>
                  <td>{new Date(r.startedAt).toLocaleDateString('de-CH')}</td>
                  <td>{r.name}</td>
                  <td>{fmtDuration(r.summary.durationSec)}</td>
                  <td>{fmtNumber(r.summary.distanceM / 1000, 1)} km</td>
                  <td>{Math.round(r.summary.tss)} TSS</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
