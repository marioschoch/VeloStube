import type { CSSProperties } from 'react';
import { useRide } from '@/store/ride';
import { useDevices } from '@/store/devices';
import { useSettings } from '@/store/settings';
import { zoneOf } from '@/ride/metrics';
import { fmtDuration, fmtNumber, useT } from '@/ui/i18n';
import { zoneColor } from '@/ui/zones';
import { Metric } from '@/ui/components/Metric';
import { CrankIcon, HeartIcon } from '@/ui/components/Icons';
import { RoadLine } from './RoadLine';

/** Animation periods change only per 5 bpm / 5 rpm bucket, so the icons don't stutter on every tick. */
const bucket = (x: number) => Math.max(5, Math.round(x / 5) * 5);

/**
 * Ride HUD: huge numbers (SPEC §14.1) in the "Stube & Strasse" style — zone badge + W/kg under the power,
 * heart and crank icons that move at the real bpm/rpm, and the road line rolling with virtual speed.
 */
export function RideHud() {
  const t = useT();
  const v = useRide((s) => s.view);
  const ftp = useSettings((s) => s.settings.ftp);
  const massKg = useSettings((s) => s.settings.riderWeightKg);
  const hrConnected = useDevices((s) => s.hr.state === 'connected');
  const estimated = useDevices((s) => !!s.live.powerEstimated);
  if (!v) return null;
  const km = v.distanceM / 1000;
  const running = v.status === 'running';
  const power = Math.round(v.power3s);
  const zone = zoneOf(power, ftp);
  const zc = zoneColor(zone);
  const hr = v.hrBpm > 0 ? Math.round(v.hrBpm) : 0;
  const cad = Math.round(v.cadenceRpm);
  return (
    <div className="ride-hud" data-testid="ride-hud">
      <Metric
        label={t('ride.power')}
        value={power}
        unit="W"
        size="xl"
        testId="ride-power"
        valueClassName={zone >= 5 ? `zone-${zone}` : ''}
      >
        <span className="power-meta">
          <span
            className={`zone-badge${zone === 2 || zone === 7 ? ' light-ink' : ''}${zone >= 6 && running ? ' hot' : ''}`}
            style={{ background: zc, '--zone-c': zc } as CSSProperties}
            data-testid="ride-zone"
          >
            {t(`zone.${zone}` as 'zone.1')}
          </span>
          {estimated && <span className="small dim">{t('ride.estimated')}</span>}
          {massKg > 0 && (
            <span className="wkg">
              {fmtNumber(power / massKg, 1)}
              <small>W/kg</small>
            </span>
          )}
        </span>
      </Metric>
      <Metric
        label={t('ride.cadence')}
        value={cad}
        unit="rpm"
        testId="ride-cadence"
        icon={
          <CrankIcon
            className={running && cad > 20 ? 'live' : ''}
            style={
              cad > 20 ? ({ '--crank': `${(60 / bucket(cad)).toFixed(2)}s` } as CSSProperties) : undefined
            }
          />
        }
      />
      <Metric
        label={t('ride.hr')}
        value={hr > 0 ? hr : hrConnected ? '…' : '–'}
        unit="bpm"
        testId="ride-hr"
        icon={
          <HeartIcon
            className={running && hr > 0 ? 'live' : ''}
            style={hr > 0 ? ({ '--beat': `${(60 / bucket(hr)).toFixed(2)}s` } as CSSProperties) : undefined}
          />
        }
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
      <RoadLine />
    </div>
  );
}
