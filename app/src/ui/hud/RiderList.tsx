import { useRemoteHud } from '@/multiplayer/groupRide';
import { mp } from '@/multiplayer/client';
import { BellIcon } from '@/ui/components/Icons';
import { useSettings } from '@/store/settings';
import { useAccount } from '@/store/account';
import { useT } from '@/ui/i18n';

/** Rider list with gaps in seconds (SPEC §12.3). */
export function RiderList() {
  const t = useT();
  const { riders, active } = useRemoteHud();
  const me = useSettings((s) => s.settings);
  const accountName = useAccount((s) => s.me?.name);
  if (!active) return null;
  const rows = [
    ...riders.map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      gap: r.gapSec,
      connected: r.connected,
      opacity: r.opacity,
    })),
    {
      id: 'self',
      name: accountName ?? me.displayName,
      color: me.riderColor,
      gap: 0,
      connected: true,
      opacity: 1,
    },
  ].sort((a, b) => b.gap - a.gap);
  return (
    <div className="panel" data-testid="rider-list">
      <h3 style={{ marginBottom: 6 }}>
        {t('group.riders')} ({rows.length})
      </h3>
      {rows.map((r) => (
        <div
          key={r.id}
          className="spread small"
          style={{ opacity: r.opacity < 1 ? 0.5 : 1 }}
          data-testid={`rider-${r.name}`}
        >
          <span>
            <span
              style={{
                display: 'inline-block',
                width: 10,
                height: 10,
                borderRadius: 5,
                background: r.color,
                marginRight: 8,
              }}
            />
            {r.id === 'self' ? <strong>{r.name}</strong> : r.name}
            {!r.connected && ' (getrennt)'}
          </span>
          <span className="mono">
            {r.id === 'self' ? '—' : `${r.gap >= 0 ? '+' : '−'}${Math.abs(r.gap).toFixed(1)} s`}
          </span>
        </div>
      ))}
      <button className="cheer-btn" onClick={() => mp.cheer()} data-testid="cheer-send">
        <BellIcon /> {t('fun.cheerSend')}
      </button>
    </div>
  );
}
