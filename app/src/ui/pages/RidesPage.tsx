import { useNavigate } from 'react-router';
import { db } from '@/db/db';
import { fmtDuration, fmtNumber, useT, dateLocale, useLanguage } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';

export function RidesPage() {
  const t = useT();
  const lang = useLanguage();
  const nav = useNavigate();
  const { data: rides } = useAsync(
    async () => (await db.rides.orderBy('startedAt').reverse().toArray()).filter((r) => !r.deleted),
    [],
  );
  return (
    <div className="grid">
      <h1>{t('rides.title')}</h1>
      <div className="card">
        {!rides || rides.length === 0 ? (
          <p className="dim">{t('rides.empty')}</p>
        ) : (
          <table className="list" data-testid="rides-list">
            <thead>
              <tr>
                <th>{t('common.date')}</th>
                <th>{t('common.name')}</th>
                <th>{t('summary.duration')}</th>
                <th>{t('summary.distance')}</th>
                <th>{t('summary.avgPower')}</th>
                <th>{t('summary.tss')}</th>
                <th>{t('rides.strava')}</th>
              </tr>
            </thead>
            <tbody>
              {rides.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => nav(`/fahrten/${r.id}`)}>
                  <td>{new Date(r.startedAt).toLocaleDateString(dateLocale(lang))}</td>
                  <td>{r.name}</td>
                  <td>{fmtDuration(r.summary.durationSec)}</td>
                  <td>{fmtNumber(r.summary.distanceM / 1000, 1)} km</td>
                  <td>{Math.round(r.summary.avgPower)} W</td>
                  <td>{Math.round(r.summary.tss)}</td>
                  <td>
                    {r.strava.state === 'done' ? (
                      <span className="badge ok">{t('rides.uploaded')}</span>
                    ) : r.strava.state === 'error' ? (
                      <span className="badge err">{t('common.error')}</span>
                    ) : (
                      <span className="dim">–</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
