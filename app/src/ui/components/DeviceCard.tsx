import { useState } from 'react';
import { hub } from '@/devices/hub';
import { useDevices, type HubRole } from '@/store/devices';
import { tr, useT } from '@/ui/i18n';
import { SIM_MODE } from '@/env';
import { useBluetooth } from '@/ui/useBluetooth';

const KIND_LABEL: Record<string, string> = {
  ftms: 'FTMS',
  fec: 'FE-C',
  'wahoo-legacy': 'Wahoo',
  elite: 'Elite',
  kinetic: 'Kinetic',
  cycleops: 'CycleOps / Saris',
  bkool: 'Bkool',
  echelon: 'Echelon',
  power: 'Cycling Power',
};

function kindLabel(kind: string): string {
  if (kind === 'hr') return tr('devices.hr');
  if (kind === 'readonly') return tr('devices.kind.readonly');
  if (kind === 'cadence' || kind === 'speed') return 'CSC';
  return KIND_LABEL[kind] ?? kind;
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
  const canPair = useBluetooth();

  async function pair(sim: boolean, all = false) {
    setBusy(true);
    try {
      await hub.pair(role, { sim, all });
    } catch (err) {
      // Chooser cancelled → NotFoundError; status shows other errors.
      if (err instanceof Error && err.name !== 'NotFoundError') console.warn(err);
    } finally {
      setBusy(false);
    }
  }

  const caps = status.caps;
  const control = caps
    ? [
        caps.erg && t('devices.can.erg'),
        caps.sim && t('devices.can.sim'),
        caps.level && t('devices.can.level'),
      ]
        .filter(Boolean)
        .join(', ')
    : '';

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
      {status.state === 'connected' && role === 'trainer' && caps && (
        <p className={`small notice${control ? '' : ' warn'}`} data-testid="trainer-control">
          {control ? t('devices.control', { list: control }) : t('devices.readonly')}
          {status.experimental && ` ${t('devices.experimental')}`}
        </p>
      )}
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
            {!SIM_MODE && canPair && (
              <button
                className="ghost"
                disabled={busy || disabled}
                onClick={() => pair(false, true)}
                title={t('devices.pairAllHint')}
                data-testid={`pair-all-${role}`}
              >
                {t('devices.pairAll')}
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
