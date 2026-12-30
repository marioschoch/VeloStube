import { useEffect, useState } from 'react';
import type { RideRecord } from '@/ride/model';
import { fitFileName } from '@/ride/fit';
import { loadShots } from '@/ride/screenshots';
import { STRAVA_EDIT_URL } from '@/sync/strava';
import { useT } from '@/ui/i18n';
import { downloadBlob, useAsync } from '@/ui/useAsync';

/**
 * The pictures taken during the ride. Strava's API takes no photos, so the rider adds them: one click saves the
 * files and opens the activity's edit page.
 */
export function RideShots({ ride }: { ride: RideRecord }) {
  const t = useT();
  const { data: shots } = useAsync(() => loadShots(ride.id), [ride.id]);
  const [urls, setUrls] = useState<string[]>([]);

  useEffect(() => {
    const made = (shots ?? []).map((s) =>
      URL.createObjectURL(new Blob([new Uint8Array(s.jpeg)], { type: 'image/jpeg' })),
    );
    setUrls(made);
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, [shots]);

  if (!shots?.length) return null;

  function download() {
    const base = fitFileName(ride).replace(/\.fit$/, '');
    shots?.forEach((s, i) => downloadBlob(new Uint8Array(s.jpeg), `${base}-${i + 1}.jpg`, 'image/jpeg'));
  }

  return (
    <div className="card grid" data-testid="ride-shots">
      <div className="spread">
        <h3 style={{ margin: 0 }}>{t('shots.title')}</h3>
        <div className="row">
          <button onClick={download} data-testid="shots-download">
            {t('shots.download')}
          </button>
          {ride.strava.state === 'done' && (
            <a
              className="btn primary"
              href={STRAVA_EDIT_URL(ride.strava.activityId)}
              target="_blank"
              rel="noreferrer"
              onClick={download}
              data-testid="shots-strava"
            >
              {t('shots.addToStrava')}
            </a>
          )}
        </div>
      </div>
      <div className="grid cols-2">
        {urls.map((u, i) => (
          <img
            key={u}
            src={u}
            alt={t('shots.alt', { n: i + 1 })}
            style={{ width: '100%', borderRadius: 8 }}
          />
        ))}
      </div>
      {ride.strava.state === 'done' && <p className="dim small">{t('shots.hint')}</p>}
    </div>
  );
}
