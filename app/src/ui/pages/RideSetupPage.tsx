import { useState } from 'react';
import { useNavigate } from 'react-router';
import { startRide } from '@/ride/manager';
import { useSettings } from '@/store/settings';
import { useDevices } from '@/store/devices';
import type { RideMode } from '@/store/settingsModel';
import { useT } from '@/ui/i18n';

/** Ride setup. P3 adds workout selection, P4 route selection and the 3D/workout view switch. */
export function RideSetupPage() {
  const t = useT();
  const nav = useNavigate();
  const settings = useSettings((s) => s.settings);
  const trainer = useDevices((s) => s.trainer);
  const [mode, setMode] = useState<RideMode>(settings.defaultFreeRideMode);

  function go() {
    startRide({ mode });
    nav('/fahren/live');
  }

  return (
    <div className="grid">
      <h1>{t('ride.title')}</h1>
      {trainer.state !== 'connected' && <p className="notice warn">{t('ride.noTrainer')}</p>}
      <div className="card grid">
        <label className="field">
          {t('ride.mode')}
          <select value={mode} onChange={(e) => setMode(e.target.value as RideMode)} data-testid="setup-mode">
            <option value="vs">{t('mode.vs')}</option>
            <option value="sim">{t('mode.sim')}</option>
            <option value="erg">{t('mode.erg')}</option>
          </select>
        </label>
        <button className="primary big" onClick={go} data-testid="setup-start">
          {t('ride.start')}
        </button>
      </div>
    </div>
  );
}
