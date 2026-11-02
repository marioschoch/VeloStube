import { useEffect, useState } from 'react';
import { simRider, type SimRiderState } from '@/devices/sim/simRider';
import { getSimTrainer } from '@/devices/sim/simDevices';
import { SIM_MODE } from '@/env';

/**
 * Simulator controls (only with ?sim=1). Keys: W/S power ±10 W, E/D cadence ±5 rpm,
 * Q toggles power/cadence rider, X toggles coasting.
 */
export function SimPanel({ compact = false }: { compact?: boolean }) {
  const [s, setS] = useState<SimRiderState>(simRider.state);
  const [hiddenMass, setHiddenMass] = useState(getSimTrainer().cfg.massKg);

  useEffect(() => simRider.subscribe(setS), []);
  useEffect(() => {
    if (!SIM_MODE) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const cur = simRider.state;
      switch (e.key.toLowerCase()) {
        case 'w':
          simRider.set({ powerW: cur.powerW + 10 });
          break;
        case 's':
          simRider.set({ powerW: cur.powerW - 10 });
          break;
        case 'e':
          simRider.set({ cadenceRpm: cur.cadenceRpm + 5 });
          break;
        case 'd':
          simRider.set({ cadenceRpm: cur.cadenceRpm - 5 });
          break;
        case 'q':
          simRider.set({ mode: cur.mode === 'power' ? 'cadence' : 'power' });
          break;
        case 'x':
          simRider.set({ coasting: !cur.coasting });
          break;
        default:
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!SIM_MODE) return null;
  return (
    <div className={compact ? 'sim-panel compact' : 'card'} data-testid="sim-panel">
      {!compact && <h3>Simulator-Fahrer</h3>}
      <div className="row">
        <label className="field">
          Modus
          <select
            value={s.mode}
            onChange={(e) => simRider.set({ mode: e.target.value as SimRiderState['mode'] })}
            data-testid="sim-mode"
          >
            <option value="power">konstante Leistung</option>
            <option value="cadence">konstante Kadenz</option>
          </select>
        </label>
        <label className="field">
          Leistung {s.powerW} W (W/S)
          <input
            type="range"
            min={0}
            max={600}
            step={5}
            value={s.powerW}
            onChange={(e) => simRider.set({ powerW: Number(e.target.value) })}
            data-testid="sim-power"
          />
        </label>
        <label className="field">
          Kadenz {s.cadenceRpm} rpm (E/D)
          <input
            type="range"
            min={0}
            max={130}
            step={1}
            value={s.cadenceRpm}
            onChange={(e) => simRider.set({ cadenceRpm: Number(e.target.value) })}
            data-testid="sim-cadence"
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={s.coasting}
            onChange={(e) => simRider.set({ coasting: e.target.checked })}
          />
          Rollen (X)
        </label>
        {!compact && (
          <label className="field">
            Verborgene Trainer-Masse m_tr {hiddenMass} kg
            <input
              type="range"
              min={50}
              max={120}
              value={hiddenMass}
              onChange={(e) => {
                const v = Number(e.target.value);
                setHiddenMass(v);
                getSimTrainer().cfg.massKg = v;
              }}
            />
          </label>
        )}
      </div>
    </div>
  );
}
