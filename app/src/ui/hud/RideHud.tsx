import { useRide } from '@/store/ride';
import { useDevices } from '@/store/devices';
import { fmtDuration, fmtNumber, useT } from '@/ui/i18n';
import { Metric } from '@/ui/components/Metric';

/** Ride HUD: huge numbers (SPEC §14.1). */
export function RideHud() {
  const t = useT();
  const v = useRide((s) => s.view);
  const hrConnected = useDevices((s) => s.hr.state === 'connected');
  if (!v) return null;
  const km = v.distanceM / 1000;
  return (
    <div className="ride-hud" data-testid="ride-hud">
      <Metric label={t('ride.power')} value={Math.round(v.power3s)} unit="W" size="xl" testId="ride-power" />
      <Metric label={t('ride.cadence')} value={Math.round(v.cadenceRpm)} unit="rpm" testId="ride-cadence" />
      <Metric
        label={t('ride.hr')}
        value={v.hrBpm > 0 ? Math.round(v.hrBpm) : hrConnected ? '…' : '–'}
        unit="bpm"
        testId="ride-hr"
      />
      <Metric
        label={t('ride.speed')}
        value={fmtNumber(v.speedMps * 3.6, 1)}
        unit="km/h"
        testId="ride-speed"
      />
      <Metric
        label={t('ride.distance')}
        value={fmtNumber(km, km < 10 ? 2 : 1)}
        unit="km"
        testId="ride-distance"
      />
      <Metric label={t('ride.time')} value={fmtDuration(v.movingSec)} testId="ride-time" />
      <Metric
        label={t('ride.elevation')}
        value={Math.round(v.altitudeM)}
        unit="m"
        size="sm"
        testId="ride-elevation"
      />
      <Metric
        label={t('ride.grade')}
        value={fmtNumber(v.gradePct, 1)}
        unit="%"
        size="sm"
        testId="ride-grade"
      />
    </div>
  );
}
