import { useT } from '@/ui/i18n';
import { useEffect, useState } from 'react';
import { hub } from '@/devices/hub';
import { useDevices, type HubRole } from '@/store/devices';

/** Last protocol log lines of a device (Click handshake bytes, trainer control point traffic). */
export function DeviceLog({ role }: { role: Extract<HubRole, 'click' | 'click2' | 'trainer'> }) {
  const state = useDevices((s) => s[role].state);
  const t = useT();
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    const add = (l: string) => setLines((x) => [...x.slice(-39), l]);
    if (role === 'trainer') return hub.trainerLog.on(add);
    return hub.controllers[role]?.onLog?.(add);
  }, [role, state]);
  if (lines.length === 0) return null;
  return (
    <details style={{ marginTop: 10 }}>
      <summary className="small dim">{t('devices.log', { n: lines.length })}</summary>
      <pre
        className="mono small"
        style={{ maxHeight: 200, overflow: 'auto', whiteSpace: 'pre-wrap' }}
        data-testid={`log-${role}`}
      >
        {lines.join('\n')}
      </pre>
    </details>
  );
}
