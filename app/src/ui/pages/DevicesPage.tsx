import { useState } from 'react';
import { Link } from 'react-router';
import { hub } from '@/devices/hub';
import { useDevices } from '@/store/devices';
import { useT } from '@/ui/i18n';
import { DeviceCard } from '@/ui/components/DeviceCard';
import { BasicHud } from '@/ui/hud/BasicHud';
import { SimPanel } from '@/ui/components/SimPanel';
import { ButtonMapping } from '@/ui/components/ButtonMapping';
import { SIM_MODE, hasWebBluetooth, platform } from '@/env';
import { BluetoothHelp } from '@/ui/components/BluetoothHelp';
import { canGetDevices } from '@/ble/registry';
import { DeviceLog } from '@/ui/components/DeviceLog';

/** Manual trainer control for checking ERG / SIM by hand. */
function ManualControl() {
  const t = useT();
  const trainer = useDevices((s) => s.trainer);
  const [erg, setErg] = useState(150);
  const [grade, setGrade] = useState(0);
  if (trainer.state !== 'connected') return null;
  return (
    <div className="grid cols-2" style={{ marginTop: 12 }}>
      <label className="field">
        ERG {erg} W
        <input
          type="range"
          min={0}
          max={500}
          step={5}
          value={erg}
          onChange={(e) => setErg(Number(e.target.value))}
          onPointerUp={() => hub.controller.setErg(erg)}
          onKeyUp={() => hub.controller.setErg(erg)}
          data-testid="manual-erg"
        />
        <button onClick={() => hub.controller.setErg(erg)} data-testid="manual-erg-apply">
          {t('devices.setErg', { w: erg })}
        </button>
      </label>
      <label className="field">
        {t('devices.simGrade', { pct: grade.toFixed(1) })}
        <input
          type="range"
          min={-10}
          max={20}
          step={0.5}
          value={grade}
          onChange={(e) => setGrade(Number(e.target.value))}
          data-testid="manual-grade"
        />
        <button
          onClick={() => hub.controller.setSim({ gradePct: grade, crr: 0.004, cwKgPerM: 0.51, windMps: 0 })}
          data-testid="manual-grade-apply"
        >
          {t('devices.setGrade', { pct: grade.toFixed(1) })}
        </button>
      </label>
    </div>
  );
}

export function DevicesPage() {
  const t = useT();
  return (
    <div className="grid">
      <div className="spread">
        <h1>{t('devices.title')}</h1>
        <Link to="/debug/ble" className="btn ghost">
          {t('nav.debug')}
        </Link>
      </div>
      <BluetoothHelp />
      {!SIM_MODE && hasWebBluetooth() && !canGetDevices() && platform() !== 'ios' && (
        <p className="notice small">{t('devices.rememberedHint')}</p>
      )}
      <BasicHud />
      <SimPanel />
      <div className="grid cols-2">
        <DeviceCard role="trainer" title={t('devices.trainer')}>
          <ManualControl />
          <DeviceLog role="trainer" />
        </DeviceCard>
        <DeviceCard role="hr" title={t('devices.hr')} />
        <DeviceCard role="power" title={t('devices.power')} />
        <DeviceCard role="cadence" title={t('devices.cadence')} />
        <DeviceCard role="speed" title={t('devices.speed')}>
          <p className="dim small">{t('devices.speedHint')}</p>
        </DeviceCard>
        <DeviceCard role="click" title={t('devices.click')}>
          <p className="dim small">{t('devices.clickHint')}</p>
          <ButtonMapping />
          <DeviceLog role="click" />
        </DeviceCard>
        <DeviceCard role="click2" title={t('devices.click2')}>
          <p className="dim small">{t('devices.click2Hint')}</p>
          <DeviceLog role="click2" />
        </DeviceCard>
      </div>
    </div>
  );
}
