import { useDevices } from '@/store/devices';
import { useT } from '@/ui/i18n';
import { Metric } from '@/ui/components/Metric';

/** Live device values (P1 basic HUD). The full ride HUD builds on the same tiles. */
export function BasicHud() {
  const t = useT();
  const live = useDevices((s) => s.live);
  return (
    <div className="card grid cols-4" data-testid="basic-hud">
      <Metric label={t('ride.power')} value={Math.round(live.powerW)} unit="W" testId="hud-power" />
      <Metric label={t('ride.cadence')} value={Math.round(live.cadenceRpm)} unit="rpm" testId="hud-cadence" />
      <Metric
        label={t('ride.hr')}
        value={live.hrBpm ? Math.round(live.hrBpm) : '–'}
        unit="bpm"
        testId="hud-hr"
      />
      <Metric label={t('ride.speed')} value={live.speedKmh.toFixed(1)} unit="km/h" testId="hud-speed" />
    </div>
  );
}
