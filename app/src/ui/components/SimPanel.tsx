import { useT } from '@/ui/i18n';
import { useEffect, useState } from 'react';
import { simRider, type SimRiderState } from '@/devices/sim/simRider';
import { SIM_MODE } from '@/env';
import { getSimClick, getSimTrainer, setSimTrainerProtocol } from '@/devices/sim/simDevices';
import type { SimTrainerProtocol } from '@/devices/sim/SimTrainerDevice';
import { useDevices } from '@/store/devices';

/**
 * Simulator controls (only with ?sim=1). Keys: W/S power ±10 W, E/D cadence ±5 rpm,
 * Q toggles power/cadence rider, X toggles coasting.
 */
export function SimPanel({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const [s, setS] = useState<SimRiderState>(simRider.state);
  const [hiddenMass, setHiddenMass] = useState(getSimTrainer().cfg.massKg);
  const [protocol, setProtocol] = useState<SimTrainerProtocol>(getSimTrainer().cfg.protocol);
  const trainerState = useDevices((d) => d.trainer.state);
  const trainerBusy = trainerState !== 'none' && trainerState !== 'error';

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
        case ']':
        case '[': {
          const b = e.key === ']' ? 'plus' : 'minus';
          if (!e.repeat) getSimClick().press(b, true);
          break;
        }
        default:
          return;
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === ']' || e.key === '[') getSimClick().press(e.key === ']' ? 'plus' : 'minus', false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onUp);
    };
  }, []);

  if (!SIM_MODE) return null;
  return (
    <div className={compact ? 'sim-panel compact' : 'card'} data-testid="sim-panel">
      {!compact && <h3>{t('sim.title')}</h3>}
      <div className="row">
        <label className="field">
          {t('sim.mode')}
          <select
            value={s.mode}
            onChange={(e) => simRider.set({ mode: e.target.value as SimRiderState['mode'] })}
            data-testid="sim-mode"
          >
            <option value="power">{t('sim.constPower')}</option>
            <option value="cadence">{t('sim.constCadence')}</option>
          </select>
        </label>
        <label className="field">
          {t('sim.power', { w: s.powerW })}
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
          {t('sim.cadence', { rpm: s.cadenceRpm })}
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
          {t('sim.coast')}
        </label>
        <span className="row" style={{ gap: 4 }}>
          <span className="small dim">Sim-Click:</span>
          <button
            onPointerDown={() => getSimClick().press('minus', true)}
            onPointerUp={() => getSimClick().press('minus', false)}
            data-testid="sim-click-minus"
          >
            − ([)
          </button>
          <button
            onPointerDown={() => getSimClick().press('plus', true)}
            onPointerUp={() => getSimClick().press('plus', false)}
            data-testid="sim-click-plus"
          >
            + (])
          </button>
        </span>
        {!compact && (
          <label className="field" title={trainerBusy ? t('sim.unpairFirst') : undefined}>
            Sim-Trainer
            <select
              value={protocol}
              disabled={trainerBusy}
              onChange={(e) => {
                const p = e.target.value as SimTrainerProtocol;
                setSimTrainerProtocol(p);
                setProtocol(p);
              }}
              data-testid="sim-trainer-protocol"
            >
              <option value="ftms">KICKR CORE (FTMS)</option>
              <option value="fec">{t('sim.fec')}</option>
              <option value="ftms-erg">{t('sim.ergOnly')}</option>
              <option value="ftms-sim">{t('sim.simOnly')}</option>
              <option value="ftms-level">{t('sim.levelOnly')}</option>
              <option value="ftms-none">{t('sim.noBrake')}</option>
            </select>
          </label>
        )}
        {!compact && (
          <label className="field">
            {t('sim.hiddenMass', { kg: hiddenMass })}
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
