import { useState } from 'react';
import { hub } from '@/devices/hub';
import { useDevices, type HubRole } from '@/store/devices';
import { tr, useT } from '@/ui/i18n';
import { SIM_MODE, hasWebBluetooth } from '@/env';

const KIND_LABEL: Record<string, string> = {
  ftms: 'FTMS',
  fec: 'FE-C',
  'wahoo-legacy': 'Wahoo (Legacy)',
  power: 'Cycling Power',
};

function kindLabel(kind: string): string {
  if (kind === 'hr') return tr('devices.hr');
  return KIND_LABEL[kind] ?? kind.toUpperCase();
}

interface Props {
  role: HubRole;
  title: string;
  disabled?: boolean;
  children?: React.ReactNode;
}

export function DeviceCard({ role, title, disabled, children }: Props) {
  const t = useT();
  const status = useDevices((s) => s[role]);
  const [busy, setBusy] = useState(false);
  const canPair = SIM_MODE || hasWebBluetooth();

  async function pair(sim: boolean) {
    setBusy(true);
    try {
      await hub.pair(role, { sim });
    } catch (err) {
      // Chooser cancelled → NotFoundError; status shows other errors.
      if (err instanceof Error && err.name !== 'NotFoundError') console.warn(err);
    } finally {
      setBusy(false);
    }
  }

  const badge =
    status.state === 'connected' ? (
      <span className="badge ok">{t('common.connected')}</span>
    ) : status.state === 'connecting' ? (
      <span className="badge warn">{t('common.connecting')}</span>
    ) : status.state === 'reconnecting' ? (
      <span className="badge warn">
        {t('devices.reconnecting')} ({(status.attempt ?? 0) + 1})
      </span>
    ) : status.state === 'error' ? (
      <span className="badge err">{t('common.error')}</span>
    ) : (
      <span className="badge">{t('common.disconnected')}</span>
    );

  return (
    <div className="card" data-testid={`device-${role}`}>
      <div className="spread">
        <h2>{title}</h2>
        {badge}
      </div>
      {status.name && (
        <p className="dim">
          {status.name}
          {status.kind ? ` · ${kindLabel(status.kind)}` : ''}
          {status.simulated ? ` · ${t('common.simulator')}` : ''}
          {typeof status.battery === 'number' ? ` · ${t('devices.battery')} ${status.battery} %` : ''}
        </p>
      )}
      {status.state === 'error' && status.error && <p className="notice err small">{status.error}</p>}
      <div className="row">
        {status.state === 'none' || status.state === 'error' ? (
          <>
            {SIM_MODE ? (
              <button
                className="primary"
                disabled={busy || disabled}
                onClick={() => pair(true)}
                data-testid={`pair-${role}`}
              >
                {t('devices.pairSim')}
              </button>
            ) : (
              <button
                className="primary"
                disabled={busy || disabled || !canPair}
                onClick={() => pair(false)}
                data-testid={`pair-${role}`}
              >
                {t('devices.pair')}
              </button>
            )}
          </>
        ) : (
          <>
            {status.state === 'reconnecting' && (
              <button onClick={() => void hub.reconnectNow(role).catch(() => undefined)}>
                {t('common.reconnect')}
              </button>
            )}
            <button className="ghost" onClick={() => void hub.detach(role)} data-testid={`unpair-${role}`}>
              {t('common.disconnect')}
            </button>
          </>
        )}
      </div>
      {children}
    </div>
  );
}
