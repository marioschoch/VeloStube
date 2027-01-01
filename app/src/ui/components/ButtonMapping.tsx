import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { rawButtons, setCapture } from '@/ride/input';
import { useSettings } from '@/store/settings';
import { useDevices } from '@/store/devices';
import type { ControlAction } from '@/store/settingsModel';
import { useT, type MessageKey } from '@/ui/i18n';

const ACTIONS: ControlAction[] = [
  'shiftUp',
  'shiftDown',
  'ergUp',
  'ergDown',
  'skip',
  'pause',
  'lap',
  'camera',
  'none',
];

/** "Press a button → assign an action" (SPEC §5.1). Keyboard (←/→, ↑/↓, Space, L, C) always works. */
export function ButtonMapping() {
  const t = useT();
  const mapping = useSettings((s) => s.settings.buttonMapping);
  const update = useSettings((s) => s.update);
  // Only the buttons of controllers that are connected (or have been pressed): the full list is long.
  const prefixes = useDevices(
    useShallow((s) => [
      ...(s.trainer.state !== 'none' ? (s.trainer.buttonPrefixes ?? []) : []),
      ...(s.click.state !== 'none' ? (s.click.buttonPrefixes ?? []) : []),
      ...(s.click2.state !== 'none' ? (s.click2.buttonPrefixes ?? []) : []),
    ]),
  );
  const [assigning, setAssigning] = useState<ControlAction | null>(null);
  const [seen, setSeen] = useState<string[]>([]);
  const [last, setLast] = useState<string | null>(null);

  useEffect(
    () =>
      rawButtons.on((b) => {
        setLast(b);
        setSeen((s) => (s.includes(b) ? s : [...s, b]));
      }),
    [],
  );

  useEffect(() => {
    if (!assigning) return;
    setCapture(true);
    const off = rawButtons.on((b) => {
      void update({ buttonMapping: { ...mapping, [b]: assigning } });
      setAssigning(null);
    });
    return () => {
      off();
      setCapture(false);
    };
  }, [assigning, mapping, update]);

  const buttons = useMemo(() => {
    const known = Object.keys(mapping).filter((b) => prefixes.includes(b.split('.')[0]!));
    return [...new Set([...known, ...seen])];
  }, [mapping, seen, prefixes]);
  return (
    <div className="grid button-mapping" style={{ gap: 8, marginTop: 12 }} data-testid="button-mapping">
      <h3>{t('devices.mapping')}</h3>
      <p className="dim small">{t('devices.mappingHint')}</p>
      {last && (
        <p className="small" data-testid="last-button">
          {t('devices.lastButton')} <span className="mono">{last}</span>
        </p>
      )}
      <table className="list">
        <tbody>
          {buttons.map((b) => (
            <tr key={b}>
              <td className="mono small">{b}</td>
              <td>
                <select
                  value={mapping[b] ?? 'none'}
                  onChange={(e) =>
                    void update({ buttonMapping: { ...mapping, [b]: e.target.value as ControlAction } })
                  }
                >
                  {ACTIONS.map((a) => (
                    <option key={a} value={a}>
                      {t(`action.${a}` as MessageKey)}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <select
          value={assigning ?? ''}
          onChange={(e) => setAssigning((e.target.value || null) as ControlAction | null)}
          data-testid="assign-action"
        >
          <option value="">{t('devices.assign')} …</option>
          {ACTIONS.filter((a) => a !== 'none').map((a) => (
            <option key={a} value={a}>
              {t(`action.${a}` as MessageKey)}
            </option>
          ))}
        </select>
        {assigning && <span className="badge warn">{t('devices.pressButton')}</span>}
      </div>
    </div>
  );
}
