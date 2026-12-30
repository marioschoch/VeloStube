import { liveQuery } from 'dexie';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { db } from '@/db/db';
import { loadRideSamples } from '@/sync/sync';
import { fitFileName } from '@/ride/fit';
import type { RideSample, StravaStatus } from '@/ride/model';
import { ZONE_HEX } from '@/ui/zones';
import { fmtDuration, fmtNumber, useT, type MessageKey, dateLocale, useLanguage } from '@/ui/i18n';
import { Metric } from '@/ui/components/Metric';
import { Chart } from '@/ui/components/Chart';
import { downloadBlob, useAsync } from '@/ui/useAsync';
import { FtpProposalCard } from '@/ui/components/FtpProposalCard';
import { RideShots } from '@/ui/components/RideShots';
import { StravaCard } from '@/ui/components/StravaCard';

function bestLabel(sec: number): string {
  return sec < 60 ? `${sec} s` : `${sec / 60} min`;
}

export function RideSummaryPage() {
  const t = useT();
  const lang = useLanguage();
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { data, reload } = useAsync(async () => {
    const ride = await db.rides.get(id);
    const samples = await loadRideSamples(id); // local, or decoded from the FIT in R2 (other device)
    const rd = await db.rideData.get(id);
    return { ride, samples, fit: rd?.fit };
  }, [id]);

  const charts = useMemo(() => buildCharts(data?.samples ?? []), [data?.samples]);

  // The automatic upload runs in the background while this page is already open.
  const [strava, setStrava] = useState<StravaStatus>();
  useEffect(() => {
    const sub = liveQuery(() => db.rides.get(id)).subscribe((r) => setStrava(r?.strava));
    return () => sub.unsubscribe();
  }, [id]);

  if (!data) return <p className="dim">{t('common.loading')}</p>;
  const { fit } = data;
  if (!data.ride) return <p>{t('misc.notFound')}</p>;
  const ride = strava ? { ...data.ride, strava } : data.ride;
  const s = ride.summary;
  const zoneTotal = s.zones.reduce((a, b) => a + b, 0) || 1;

  return (
    <div className="grid" data-testid="summary">
      <div className="spread">
        <div>
          <h1>{ride.name}</h1>
          <p className="dim">
            {new Date(ride.startedAt).toLocaleString(dateLocale(lang))}
            {ride.routeName ? ` · ${ride.routeName}` : ''}
          </p>
        </div>
        <div className="row">
          <button
            className="primary"
            disabled={!fit}
            onClick={() =>
              fit && downloadBlob(new Uint8Array(fit), fitFileName(ride), 'application/octet-stream')
            }
            data-testid="download-fit"
          >
            {t('rides.downloadFit')}
          </button>
          <button
            className="danger"
            onClick={async () => {
              await db.rideShots.delete(ride.id);
              await db.rides.update(ride.id, { deleted: true, updatedAt: Date.now() });
              nav('/fahrten');
            }}
          >
            {t('rides.delete')}
          </button>
        </div>
      </div>

      <FtpProposalCard ride={ride} />
      <StravaCard ride={ride} onChange={reload} />
      <RideShots ride={ride} />

      <div className="card grid cols-4" data-testid="summary-metrics">
        <Metric
          size="sm"
          label={t('summary.duration')}
          value={fmtDuration(s.durationSec)}
          testId="sum-duration"
        />
        <Metric
          size="sm"
          label={t('summary.distance')}
          value={fmtNumber(s.distanceM / 1000, 2)}
          unit="km"
          testId="sum-distance"
        />
        <Metric size="sm" label={t('summary.elevationGain')} value={Math.round(s.elevationGainM)} unit="m" />
        <Metric
          size="sm"
          label={t('summary.avgPower')}
          value={Math.round(s.avgPower)}
          unit="W"
          testId="sum-avg-power"
        />
        <Metric size="sm" label={t('summary.maxPower')} value={Math.round(s.maxPower)} unit="W" />
        <Metric size="sm" label={t('summary.np')} value={Math.round(s.np)} unit="W" testId="sum-np" />
        <Metric size="sm" label={t('summary.if')} value={fmtNumber(s.if, 2)} />
        <Metric size="sm" label={t('summary.tss')} value={Math.round(s.tss)} testId="sum-tss" />
        <Metric size="sm" label={t('summary.avgHr')} value={s.avgHr ? Math.round(s.avgHr) : '–'} unit="bpm" />
        <Metric size="sm" label={t('summary.maxHr')} value={s.maxHr ? Math.round(s.maxHr) : '–'} unit="bpm" />
        <Metric size="sm" label={t('summary.kj')} value={Math.round(s.kj)} unit="kJ" />
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3>{t('summary.zones')}</h3>
          <div className="grid" style={{ gap: 6 }}>
            {s.zones.map((sec, i) => (
              <div key={i} className="row" style={{ flexWrap: 'nowrap' }}>
                <span style={{ width: 150 }} className={`zone-${i + 1} small`}>
                  {t(`zone.${i + 1}` as MessageKey)}
                </span>
                <div style={{ flex: 1, background: 'var(--raised)', borderRadius: 4, height: 18 }}>
                  <div
                    style={{
                      width: `${(sec / zoneTotal) * 100}%`,
                      height: '100%',
                      background: ZONE_HEX[i],
                      borderRadius: 4,
                    }}
                  />
                </div>
                <span className="mono small" style={{ width: 64, textAlign: 'right' }}>
                  {fmtDuration(sec)}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <h3>{t('summary.curve')}</h3>
          <div className="grid cols-4">
            {s.bests.map((b) => (
              <Metric
                key={b.sec}
                size="sm"
                label={bestLabel(b.sec)}
                value={b.watts ? Math.round(b.watts) : '–'}
                unit="W"
              />
            ))}
          </div>
        </div>
      </div>

      <div className="card grid">
        <h3>{t('summary.charts')}</h3>
        {charts && (
          <>
            <Chart
              x={charts.x}
              series={[{ label: 'W', values: charts.power, color: '#d52b1e', fill: 'rgba(213,43,30,0.12)' }]}
              yLabel="W"
              testId="chart-power"
            />
            <Chart
              x={charts.x}
              series={[{ label: 'bpm', values: charts.hr, color: '#1f2023' }]}
              height={140}
              yLabel="bpm"
            />
            <Chart
              x={charts.x}
              series={[{ label: 'rpm', values: charts.cadence, color: '#535a61' }]}
              height={140}
              yLabel="rpm"
            />
            <Chart
              x={charts.x}
              series={[{ label: 'm', values: charts.alt, color: '#535a61', fill: 'rgba(83,90,97,0.14)' }]}
              height={140}
              yLabel="m"
            />
          </>
        )}
      </div>
      <p>
        <Link to="/fahrten">← {t('nav.rides')}</Link>
      </p>
    </div>
  );
}

function buildCharts(samples: RideSample[]) {
  if (samples.length === 0) return null;
  return {
    x: samples.map((s) => s.el),
    power: samples.map((s) => s.power),
    hr: samples.map((s) => (s.hr > 0 ? s.hr : null)),
    cadence: samples.map((s) => s.cadence),
    alt: samples.map((s) => s.alt),
  };
}
