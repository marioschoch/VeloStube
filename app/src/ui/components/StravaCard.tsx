import { useState } from 'react';
import type { RideRecord, StravaStatus } from '@/ride/model';
import { useAccount } from '@/store/account';
import { useSettings } from '@/store/settings';
import { STRAVA_ACTIVITY_URL, uploadRideToStrava } from '@/sync/strava';
import { useT } from '@/ui/i18n';

/** Strava status + upload on the summary page (SPEC §11.2/11.3). */
export function StravaCard({ ride, onChange }: { ride: RideRecord; onChange: () => void }) {
  const t = useT();
  const loggedIn = useAccount((s) => s.status === 'loggedIn');
  const policy = useSettings((s) => s.settings.uploadPolicy);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const st: StravaStatus = ride.strava;
  if (!loggedIn) return null;

  async function upload() {
    setBusy(true);
    await uploadRideToStrava(ride, { onStatus: () => onChange() });
    setBusy(false);
    onChange();
  }

  const fresh = Date.now() - ride.endedAt < 10 * 60_000;
  const ask = policy === 'ask' && st.state === 'none' && fresh && !dismissed;

  return (
    <div className="card spread" data-testid="strava-card">
      <div>
        <h3 style={{ margin: 0 }}>{t('rides.strava')}</h3>
        {st.state === 'done' && (
          <a
            className="view-on-strava"
            href={STRAVA_ACTIVITY_URL(st.activityId)}
            target="_blank"
            rel="noreferrer"
            data-testid="strava-link"
          >
            View on Strava
          </a>
        )}
        {st.state === 'uploading' && <span className="dim">{t('rides.stravaUploading')}</span>}
        {st.state === 'error' && (
          <span className="zone-6">{t('rides.stravaError', { msg: st.message })}</span>
        )}
        {ask && <p className="notice warn small">{t('rides.stravaAsk')}</p>}
      </div>
      <div className="row">
        {(st.state === 'none' || st.state === 'error') && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => void upload()}
            data-testid="strava-upload"
          >
            {busy ? t('rides.stravaUploading') : t('rides.stravaUpload')}
          </button>
        )}
        {ask && (
          <button className="ghost" onClick={() => setDismissed(true)}>
            {t('common.no')}
          </button>
        )}
      </div>
    </div>
  );
}
