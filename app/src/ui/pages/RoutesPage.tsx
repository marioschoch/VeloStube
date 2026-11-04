import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { importGpx, type ImportStep } from '@/routes/pipeline';
import { deleteRoute, listRoutes } from '@/routes/library';
import type { ProcessedRoute } from '@/routes/model';
import { fmtNumber, useT, type MessageKey } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { ROUTE_KIND, routeKind } from '@/ui/routeKind';
import { Minimap } from '@/ui/components/Minimap';
import { ElevationProfile } from '@/ui/components/ElevationProfile';

const STEPS: ImportStep[] = ['parse', 'project', 'resample', 'elevation', 'smooth', 'save'];

export function RoutesPage() {
  const t = useT();
  const fileRef = useRef<HTMLInputElement>(null);
  const { data: routes, reload } = useAsync(() => listRoutes(), []);
  const [params] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(params.get('route'));
  const [progress, setProgress] = useState<Partial<Record<ImportStep, number>> | null>(null);
  const [messages, setMessages] = useState<string[]>([]);
  const selected: ProcessedRoute | undefined = (routes ?? []).find((r) => r.id === selectedId) ?? routes?.[0];

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    const msgs: string[] = [];
    for (const f of Array.from(files)) {
      setProgress({});
      try {
        const r = await importGpx(await f.text(), {
          onProgress: (step, frac) => setProgress((p) => ({ ...(p ?? {}), [step]: frac })),
        });
        msgs.push(...r.warnings.map((w) => `${f.name}: ${w}`));
        setSelectedId(r.route.id);
      } catch (err) {
        msgs.push(`${f.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setMessages(msgs);
    setProgress(null);
    reload();
    if (fileRef.current) fileRef.current.value = '';
  }

  return (
    <div className="grid">
      <div className="spread">
        <h1>{t('routes.title')}</h1>
        <button
          className="primary"
          onClick={() => fileRef.current?.click()}
          disabled={!!progress}
          data-testid="gpx-import"
        >
          {progress ? t('routes.importing') : t('routes.import')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".gpx,application/gpx+xml"
          multiple
          hidden
          onChange={(e) => void onFiles(e.target.files)}
          data-testid="gpx-input"
        />
      </div>
      {progress && (
        <div className="card" data-testid="import-progress">
          {STEPS.map((s) => (
            <div key={s} className="row" style={{ flexWrap: 'nowrap' }}>
              <span style={{ width: 220 }}>{t(`routes.step.${s}` as MessageKey)}</span>
              <div style={{ flex: 1, background: 'var(--bg)', borderRadius: 6, height: 10 }}>
                <div
                  style={{
                    width: `${(progress[s] ?? 0) * 100}%`,
                    height: '100%',
                    background: 'var(--ok)',
                    borderRadius: 6,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
      {messages.length > 0 && (
        <p className="notice warn" style={{ whiteSpace: 'pre-line' }} data-testid="import-messages">
          {messages.join('\n')}
        </p>
      )}
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <table className="list" data-testid="routes-list">
            <thead>
              <tr>
                <th>Name</th>
                <th>km</th>
                <th>{t('routes.ascent')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(routes ?? []).map((r) => (
                <tr
                  key={r.id}
                  className="clickable"
                  onClick={() => setSelectedId(r.id)}
                  data-testid={`route-row-${r.id}`}
                >
                  <td>
                    <strong>{r.meta.name}</strong>
                    <div className="dim small">
                      {t(ROUTE_KIND[routeKind(r)])} · {t('routes.elevationSource')}:{' '}
                      {t(`routes.source.${r.meta.elevationSource}` as MessageKey)} · {r.climbs.length}{' '}
                      {t('routes.climbs')}
                    </div>
                  </td>
                  <td>{fmtNumber(r.meta.distanceM / 1000, 1)}</td>
                  <td>{Math.round(r.meta.ascentM)} m</td>
                  <td>
                    <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                      <Link
                        className="btn"
                        to={`/fahren?route=${encodeURIComponent(r.id)}`}
                        onClick={(e) => e.stopPropagation()}
                        data-testid={`route-ride-${r.id}`}
                      >
                        {t('ride.start')}
                      </Link>
                      {!r.meta.builtin && (
                        <button
                          className="ghost"
                          onClick={async (e) => {
                            e.stopPropagation();
                            await deleteRoute(r.id);
                            reload();
                          }}
                          aria-label={`${r.meta.name} löschen`}
                        >
                          {t('common.delete')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {selected && (
          <div className="card grid" data-testid="route-preview">
            <h2>{selected.meta.name}</h2>
            <Minimap route={selected} height={320} testId="route-map" />
            <ElevationProfile route={selected} showAhead={false} height={110} />
            <div className="small dim">
              {selected.climbs.map((c, i) => (
                <div key={i}>
                  {t('routes.climbs')} {i + 1}: km {fmtNumber(c.startD / 1000, 1)}–
                  {fmtNumber(c.endD / 1000, 1)} · {fmtNumber(c.lengthM / 1000, 1)} km · Ø{' '}
                  {fmtNumber(c.avgGradePct, 1)} % · +{Math.round(c.gainM)} m
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
