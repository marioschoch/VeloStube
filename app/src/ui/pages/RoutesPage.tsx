import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { db } from '@/db/db';
import { parseGpx, type ParsedGpx } from '@/routes/gpx';
import { importGpx, type ImportStep } from '@/routes/pipeline';
import { deleteRoute, listRoutes } from '@/routes/library';
import type { ProcessedRoute } from '@/routes/model';
import { cumulativeDistance, maxTrim } from '@/routes/trim';
import {
  startTerrainBuild,
  terrainEligibility,
  oldTerrainIds,
  terrainIds,
  useTerrainJobs,
  type TerrainJob,
} from '@/routes/terrain/jobs';
import { listPublicRoutes, refreshPublicRoutes } from '@/routes/public';
import { api, ApiError, type OwnSubmission } from '@/sync/api';
import { useAccount } from '@/store/account';
import { fmtNumber, useT, type MessageKey } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { ROUTE_KIND, routeKind } from '@/ui/routeKind';
import { Minimap } from '@/ui/components/Minimap';
import { ElevationProfile } from '@/ui/components/ElevationProfile';
import { TrimMap } from '@/ui/components/TrimMap';
import { ConnectWithStrava } from '@/ui/components/AccountCard';

const STEPS: ImportStep[] = ['parse', 'project', 'resample', 'elevation', 'smooth', 'save'];
/** Longest cut at one end the sliders offer (m). */
const TRIM_SLIDER_MAX = 20_000;

interface PendingFile {
  fileName: string;
  xml: string;
  gpx: ParsedGpx;
  cum: number[];
}

function Bar({ fraction }: { fraction: number }) {
  return (
    <div style={{ flex: 1, background: 'var(--bg)', borderRadius: 6, height: 10, minWidth: 80 }}>
      <div
        style={{
          width: `${Math.round(fraction * 100)}%`,
          height: '100%',
          background: 'var(--ok)',
          borderRadius: 6,
        }}
      />
    </div>
  );
}

/** Name + cut start/end before the import (SPEC §8.1 step 0). */
function TrimDialog({
  file,
  queued,
  onImport,
  onCancel,
}: {
  file: PendingFile;
  queued: number;
  onImport: (name: string, startM: number, endM: number) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(file.gpx.name);
  const [startM, setStartM] = useState(0);
  const [endM, setEndM] = useState(0);
  const total = file.cum[file.cum.length - 1] ?? 0;
  const first = file.gpx.points[0];
  const last = file.gpx.points[file.gpx.points.length - 1];
  const looksLikeLoop =
    !!first && !!last && Math.hypot((first.lat - last.lat) * 111_000, (first.lon - last.lon) * 76_000) < 100;
  const slider = (
    label: MessageKey,
    value: number,
    other: number,
    set: (v: number) => void,
    testId: string,
  ) => {
    const max = Math.max(0, Math.min(TRIM_SLIDER_MAX, Math.floor(maxTrim(total, other) / 50) * 50));
    return (
      <label className="grid" style={{ gap: 4 }}>
        <span className="spread small">
          <span>{t(label)}</span>
          <span className="num">{fmtNumber(value / 1000, 2)} km</span>
        </span>
        <input
          type="range"
          min={0}
          max={max}
          step={50}
          value={Math.min(value, max)}
          onChange={(e) => set(Number(e.target.value))}
          disabled={max === 0}
          data-testid={testId}
        />
      </label>
    );
  };
  return (
    <div className="card grid" data-testid="trim-dialog">
      <div className="spread">
        <h2>{t('routes.trim.title')}</h2>
        <span className="dim small">{file.fileName}</span>
      </div>
      <p className="dim small" style={{ margin: 0 }}>
        {t('routes.trim.hint')}
      </p>
      <label className="grid" style={{ gap: 4 }}>
        <span className="small">{t('routes.trim.name')}</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          data-testid="trim-name"
        />
      </label>
      <TrimMap points={file.gpx.points} cum={file.cum} startM={startM} endM={endM} />
      <div className="grid cols-2">
        {slider('routes.trim.start', startM, endM, setStartM, 'trim-start')}
        {slider('routes.trim.end', endM, startM, setEndM, 'trim-end')}
      </div>
      <div className="small dim">
        {t('routes.trim.remaining', {
          km: fmtNumber((total - startM - endM) / 1000, 1),
          total: fmtNumber(total / 1000, 1),
        })}
        {looksLikeLoop && (startM > 0 || endM > 0) ? ` ${t('routes.trim.loopHint')}` : ''}
        {queued > 0 ? ` ${t('routes.trim.queue', { n: queued })}` : ''}
      </div>
      <div className="row">
        <button
          className="primary"
          onClick={() => onImport(name.trim() || file.gpx.name, startM, endM)}
          data-testid="trim-confirm"
        >
          {t('common.import')}
        </button>
        <button className="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}

function TerrainBadge({
  route,
  has,
  job,
}: {
  route: ProcessedRoute;
  has: boolean;
  job: TerrainJob | undefined;
}) {
  const t = useT();
  if (route.meta.builtin || route.meta.public) return null;
  if (job?.status === 'building')
    return (
      <span className="badge warn">
        {t('routes.terrain.building', { pct: Math.round(job.fraction * 100) })}
      </span>
    );
  if (has) return <span className="badge ok">{t('routes.terrain.real')}</span>;
  return <span className="badge">{t('routes.terrain.generated')}</span>;
}

/** Real terrain of an imported route: status, progress, (re)start. */
function TerrainPanel({
  route,
  has,
  old,
  job,
}: {
  route: ProcessedRoute;
  has: boolean;
  /** The stored terrain predates buildings and town signs. */
  old: boolean;
  job: TerrainJob | undefined;
}) {
  const t = useT();
  const eligibility = useMemo(() => terrainEligibility(route), [route]);
  if (has && !old && job?.status !== 'building') return null;
  if (eligibility === 'outside') return <p className="small dim">{t('routes.terrain.outside')}</p>;
  if (eligibility === 'tooLarge') return <p className="small dim">{t('routes.terrain.tooLarge')}</p>;
  if (job?.status === 'building')
    return (
      <div className="grid" style={{ gap: 6 }} data-testid="terrain-progress">
        <div className="row small" style={{ flexWrap: 'nowrap' }}>
          <span style={{ width: 200 }}>{t(`routes.terrain.phase.${job.phase}` as MessageKey)}</span>
          <Bar fraction={job.fraction} />
          <span className="num" style={{ width: 44, textAlign: 'right' }}>
            {Math.round(job.fraction * 100)} %
          </span>
        </div>
        <span className="small dim">{t('routes.terrain.hint')}</span>
      </div>
    );
  return (
    <div className="grid" style={{ gap: 6 }}>
      {job?.status === 'error' && (
        <p className="notice warn small" style={{ margin: 0 }}>
          {t('routes.terrain.error', { msg: job.message })}
        </p>
      )}
      {has && (
        <p className="small" style={{ margin: 0 }}>
          {t('routes.terrain.upgradeHint')}
        </p>
      )}
      <div className="row">
        <button
          onClick={() => void startTerrainBuild(route)}
          data-testid={has ? 'terrain-upgrade' : 'terrain-build'}
        >
          {job?.status === 'error'
            ? t('routes.terrain.retry')
            : has
              ? t('routes.terrain.upgrade')
              : t('routes.terrain.build')}
        </button>
        <span className="small dim">{t('routes.terrain.hint')}</span>
      </div>
    </div>
  );
}

/** Propose an imported route (with its terrain) for everyone (SPEC §8.5). */
function ProposePanel({
  route,
  has,
  submissions,
  limitPerDay,
  onSent,
}: {
  route: ProcessedRoute;
  has: boolean;
  submissions: OwnSubmission[] | undefined;
  limitPerDay: number;
  onSent: () => void;
}) {
  const t = useT();
  const status = useAccount((s) => s.status);
  const isAdmin = useAccount((s) => !!s.me?.admin);
  const [name, setName] = useState(route.meta.name);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const mine = (submissions ?? []).filter((s) => s.routeId === route.id);
  const latest = mine[0];
  const recent = (submissions ?? []).filter((s) => s.createdAt > Date.now() - 24 * 3600_000).length;
  const left = Math.max(0, limitPerDay - recent);

  async function send() {
    setBusy(true);
    setErr(null);
    try {
      const terrain = await db.terrains.get(route.id);
      if (!terrain) throw new Error(t('routes.propose.needTerrain'));
      const p0 = route.points[0]!;
      await api.submitRoute(
        {
          routeId: route.id,
          name: name.trim(),
          ...(note.trim() ? { note: note.trim() } : {}),
          distanceM: route.meta.distanceM,
          ascentM: route.meta.ascentM,
          startLat: p0.lat,
          startLon: p0.lon,
        },
        JSON.stringify(route),
        terrain.bytes,
      );
      setSent(true);
      onSent();
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) setErr(t('routes.propose.limit', { max: limitPerDay }));
      else setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const body = (() => {
    if (status !== 'loggedIn')
      return (
        <div className="grid" style={{ gap: 8 }}>
          <span className="small dim">{t('routes.propose.needLogin')}</span>
          <div>
            <ConnectWithStrava />
          </div>
        </div>
      );
    if (sent) return <p className="notice small">{t('routes.propose.sent')}</p>;
    if (latest?.status === 'pending')
      return <span className="badge warn">{t('routes.propose.pending')}</span>;
    if (latest?.status === 'approved')
      return <span className="badge ok">{t('routes.propose.approved')}</span>;
    if (!has) return <span className="small dim">{t('routes.propose.needTerrain')}</span>;
    return (
      <div className="grid" style={{ gap: 8 }}>
        {latest?.status === 'rejected' && (
          <p className="notice warn small" style={{ margin: 0 }}>
            {t('routes.propose.rejected')}
            {latest.reason ? ` ${latest.reason}` : ''}
          </p>
        )}
        <span className="small dim">{t('routes.propose.hint')}</span>
        <span className="small">{t('routes.propose.privacy')}</span>
        <label className="grid" style={{ gap: 4 }}>
          <span className="small">{t('routes.propose.name')}</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            data-testid="propose-name"
          />
        </label>
        <label className="grid" style={{ gap: 4 }}>
          <span className="small">{t('routes.propose.note')}</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />
        </label>
        <div className="row">
          <button
            className="primary"
            onClick={() => void send()}
            disabled={busy || name.trim().length < 2 || (!isAdmin && left === 0)}
            data-testid="propose-send"
          >
            {busy
              ? t('routes.propose.sending')
              : latest?.status === 'rejected'
                ? t('routes.propose.again')
                : t('routes.propose.send')}
          </button>
          {!isAdmin && (
            <span className="small dim">
              {left === 0
                ? t('routes.propose.limit', { max: limitPerDay })
                : t('routes.propose.left', { n: left, max: limitPerDay })}
            </span>
          )}
        </div>
        {err && <p className="notice err small">{err}</p>}
      </div>
    );
  })();

  return (
    <div className="card grid" style={{ gap: 8 }} data-testid="propose-panel">
      <h3 style={{ margin: 0 }}>{t('routes.propose.title')}</h3>
      {body}
    </div>
  );
}

export function RoutesPage() {
  const t = useT();
  const fileRef = useRef<HTMLInputElement>(null);
  const { data: routes, reload } = useAsync(() => listRoutes(), []);
  const terrainVersion = useTerrainJobs((s) => s.version);
  const jobs = useTerrainJobs((s) => s.jobs);
  const { data: withTerrain } = useAsync(() => terrainIds(), [terrainVersion, routes]);
  const { data: oldTerrain } = useAsync(() => oldTerrainIds(), [terrainVersion, routes]);
  const account = useAccount((s) => s.status);
  const { data: mine, reload: reloadMine } = useAsync(
    () => (account === 'loggedIn' ? api.mySubmissions() : Promise.resolve(null)),
    [account],
  );
  const [params] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(params.get('route'));
  const [progress, setProgress] = useState<Partial<Record<ImportStep, number>> | null>(null);
  const [messages, setMessages] = useState<string[]>([]);
  const [queue, setQueue] = useState<PendingFile[]>([]);
  const selected: ProcessedRoute | undefined = (routes ?? []).find((r) => r.id === selectedId) ?? routes?.[0];

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    const msgs: string[] = [];
    const next: PendingFile[] = [];
    for (const f of Array.from(files)) {
      try {
        const xml = await f.text();
        const gpx = parseGpx(xml);
        next.push({ fileName: f.name, xml, gpx, cum: cumulativeDistance(gpx.points) });
      } catch (err) {
        msgs.push(`${f.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setMessages(msgs);
    setQueue((q) => [...q, ...next]);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function runImport(file: PendingFile, name: string, trimStartM: number, trimEndM: number) {
    setQueue((q) => q.slice(1));
    setProgress({});
    const msgs: string[] = [];
    try {
      const r = await importGpx(file.xml, {
        name,
        trimStartM,
        trimEndM,
        onProgress: (step, frac) => setProgress((p) => ({ ...(p ?? {}), [step]: frac })),
      });
      msgs.push(...r.warnings.map((w) => `${file.fileName}: ${w}`));
      // The same route is already public: the list shows the public one (with its terrain) instead.
      const pub = (await listPublicRoutes().catch(() => [])).find((p) => p.meta.sourceRouteId === r.route.id);
      if (pub) {
        msgs.push(`${file.fileName}: ${t('routes.alreadyPublic', { name: pub.meta.name })}`);
        setSelectedId(pub.id);
      } else {
        setSelectedId(r.route.id);
        // Real terrain in the background; the route can be ridden right away (generated world until then).
        if (terrainEligibility(r.route) === 'ok') void startTerrainBuild(r.route);
      }
    } catch (err) {
      msgs.push(`${file.fileName}: ${err instanceof Error ? err.message : String(err)}`);
    }
    setMessages((m) => [...m, ...msgs]);
    setProgress(null);
    reload();
  }

  const has = (id: string) => !!withTerrain?.has(id);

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
      {queue[0] && !progress && (
        <TrimDialog
          key={`${queue[0].fileName}-${queue.length}`}
          file={queue[0]}
          queued={queue.length - 1}
          onImport={(name, a, b) => void runImport(queue[0]!, name, a, b)}
          onCancel={() => setQueue((q) => q.slice(1))}
        />
      )}
      {progress && (
        <div className="card" data-testid="import-progress">
          {STEPS.map((s) => (
            <div key={s} className="row" style={{ flexWrap: 'nowrap' }}>
              <span style={{ width: 220 }}>{t(`routes.step.${s}` as MessageKey)}</span>
              <Bar fraction={progress[s] ?? 0} />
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
          <table className="list routes-table" data-testid="routes-list">
            <thead>
              <tr>
                <th>{t('common.name')}</th>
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
                      {t(r.climbs.length === 1 ? 'routes.climb' : 'routes.climbs')}
                    </div>
                    <div className="row" style={{ gap: 6, marginTop: 4 }}>
                      {r.meta.public && <span className="badge ok">{t('routes.public')}</span>}
                      <TerrainBadge route={r} has={has(r.id)} job={jobs[r.id]} />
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
                      {!r.meta.builtin && !r.meta.public && (
                        <button
                          className="ghost"
                          onClick={async (e) => {
                            e.stopPropagation();
                            await deleteRoute(r.id);
                            reload();
                          }}
                          aria-label={t('routes.delete', { name: r.meta.name })}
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
          <div className="grid" style={{ alignContent: 'start' }}>
            <div className="card grid" data-testid="route-preview">
              <h2>{selected.meta.name}</h2>
              <Minimap route={selected} height={320} testId="route-map" />
              <ElevationProfile route={selected} showAhead={false} height={110} />
              <div className="small dim">
                {selected.climbs.map((c, i) => (
                  <div key={i}>
                    {t('routes.climb')} {i + 1}: km {fmtNumber(c.startD / 1000, 1)}–
                    {fmtNumber(c.endD / 1000, 1)} · {fmtNumber(c.lengthM / 1000, 1)} km · Ø{' '}
                    {fmtNumber(c.avgGradePct, 1)} % · +{Math.round(c.gainM)} m
                  </div>
                ))}
              </div>
              {!selected.meta.builtin && !selected.meta.public && (
                <TerrainPanel
                  route={selected}
                  has={has(selected.id)}
                  old={!!oldTerrain?.has(selected.id)}
                  job={jobs[selected.id]}
                />
              )}
            </div>
            {!selected.meta.builtin && !selected.meta.public && (
              <ProposePanel
                key={selected.id}
                route={selected}
                has={has(selected.id)}
                submissions={mine?.submissions}
                limitPerDay={mine?.limitPerDay ?? 5}
                onSent={() => {
                  reloadMine();
                  refreshPublicRoutes();
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
