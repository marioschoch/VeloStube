import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { ProcessedRoute } from '@/routes/model';
import { refreshPublicRoutes } from '@/routes/public';
import { api, type AdminSubmission, type SubmissionStatus } from '@/sync/api';
import { useAccount } from '@/store/account';
import { currentLanguage, dateLocale, fmtNumber, useT, type MessageKey } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { Minimap } from '@/ui/components/Minimap';
import { ElevationProfile } from '@/ui/components/ElevationProfile';
import { inflateTerrain } from '@/world/terrain/data';

const TABS: SubmissionStatus[] = ['pending', 'approved', 'rejected'];

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleString(dateLocale(currentLanguage()), {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

/** One proposal: map, profile, terrain check, decision. */
function Review({ sub, onDecided }: { sub: AdminSubmission; onDecided: (s: AdminSubmission) => void }) {
  const t = useT();
  const [name, setName] = useState(sub.name);
  const [reason, setReason] = useState(sub.reason ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { data: route } = useAsync(() => api.adminSubmissionRoute<ProcessedRoute>(sub.id), [sub.id]);
  const { data: terrain } = useAsync(async () => {
    try {
      const td = await inflateTerrain(await api.adminSubmissionTerrain(sub.id));
      return {
        ok: true as const,
        msg: t('admin.terrainOk', {
          near: td.near.cell,
          far: td.far.cell,
          cover: td.coverNear.cell,
          buildings: td.buildings.length,
          towns: td.towns.length,
        }),
      };
    } catch (e) {
      return {
        ok: false as const,
        msg: t('admin.terrainBad', { msg: e instanceof Error ? e.message : String(e) }),
      };
    }
  }, [sub.id]);

  async function decide(action: 'approve' | 'reject' | 'withdraw') {
    setBusy(true);
    setErr(null);
    try {
      const body: { action: typeof action; name?: string; reason?: string } = { action };
      if (action === 'approve') body.name = name.trim();
      else if (reason.trim()) body.reason = reason.trim();
      onDecided(await api.decideSubmission(sub.id, body));
      refreshPublicRoutes();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card grid" data-testid="admin-review">
      <div className="spread">
        <h2 style={{ margin: 0 }}>{sub.name}</h2>
        <span
          className={`badge ${sub.status === 'approved' ? 'ok' : sub.status === 'pending' ? 'warn' : 'err'}`}
        >
          {t(`admin.status.${sub.status}` as MessageKey)}
        </span>
      </div>
      <div className="small dim">
        {t('admin.by', { name: sub.userName, date: fmtDate(sub.createdAt) })} ·{' '}
        {fmtNumber(sub.distanceM / 1000, 1)} km · {Math.round(sub.ascentM)} {t('common.climbUnit')}
      </div>
      {sub.note && (
        <p className="well small" style={{ margin: 0, padding: 12 }}>
          {sub.note}
        </p>
      )}
      {route ? (
        <>
          <Minimap route={route} height={360} testId="admin-map" />
          <ElevationProfile route={route} showAhead={false} height={110} />
        </>
      ) : (
        <p className="dim">{t('common.loading')}</p>
      )}
      {terrain && (
        <p className={`notice small ${terrain.ok ? '' : 'err'}`} style={{ margin: 0 }}>
          {terrain.msg}
        </p>
      )}
      <p className="small" style={{ margin: 0 }}>
        {t('admin.privacy')}
      </p>
      {sub.status !== 'approved' && (
        <label className="grid" style={{ gap: 4 }}>
          <span className="small">{t('admin.name')}</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            data-testid="admin-name"
          />
        </label>
      )}
      {sub.status !== 'rejected' && (
        <label className="grid" style={{ gap: 4 }}>
          <span className="small">{t('admin.reason')}</span>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={2} />
        </label>
      )}
      <div className="row">
        {sub.status !== 'approved' && (
          <button
            className="primary"
            disabled={busy || name.trim().length < 2 || terrain?.ok === false}
            onClick={() => void decide('approve')}
            data-testid="admin-approve"
          >
            {t('admin.approve')}
          </button>
        )}
        {sub.status === 'pending' && (
          <button disabled={busy} onClick={() => void decide('reject')} data-testid="admin-reject">
            {t('admin.reject')}
          </button>
        )}
        {sub.status === 'approved' && (
          <button disabled={busy} onClick={() => void decide('withdraw')} data-testid="admin-withdraw">
            {t('admin.withdraw')}
          </button>
        )}
      </div>
      {err && <p className="notice err small">{err}</p>}
    </div>
  );
}

export function AdminRoutesPage() {
  const t = useT();
  const status = useAccount((s) => s.status);
  const admin = useAccount((s) => !!s.me?.admin);
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<SubmissionStatus>('pending');
  const { data, reload } = useAsync(
    () => (admin ? api.adminSubmissions(tab) : Promise.resolve({ submissions: [] })),
    [admin, tab],
  );
  const subs = data?.submissions ?? [];
  const selectedId = params.get('id');
  const selected = subs.find((s) => s.id === selectedId) ?? subs[0];

  // A link from the e-mail may point at a proposal in another tab.
  const { data: linked } = useAsync(
    () => (admin && selectedId ? api.adminSubmissions() : Promise.resolve(null)),
    [admin, selectedId],
  );
  useEffect(() => {
    const s = linked?.submissions.find((x) => x.id === selectedId);
    if (s && s.status !== tab) setTab(s.status);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked]);

  if (status === 'unknown') return <p className="dim">{t('common.loading')}</p>;
  if (!admin)
    return (
      <div className="grid">
        <h1>{t('admin.title')}</h1>
        <p className="card">{t('admin.noAccess')}</p>
      </div>
    );

  return (
    <div className="grid">
      <h1>{t('admin.title')}</h1>
      <div className="row" role="tablist">
        {TABS.map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={tab === s}
            className={tab === s ? 'primary' : 'ghost'}
            onClick={() => {
              setTab(s);
              setParams({});
            }}
          >
            {t(`admin.status.${s}` as MessageKey)}
          </button>
        ))}
      </div>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="card">
          {subs.length === 0 ? (
            <p className="dim">{t('admin.empty')}</p>
          ) : (
            <table className="list" data-testid="admin-list">
              <tbody>
                {subs.map((s) => (
                  <tr key={s.id} className="clickable" onClick={() => setParams({ id: s.id })}>
                    <td>
                      <strong>{s.name}</strong>
                      <div className="small dim">
                        {t('admin.by', { name: s.userName, date: fmtDate(s.createdAt) })}
                      </div>
                    </td>
                    <td>{fmtNumber(s.distanceM / 1000, 1)} km</td>
                    <td>
                      {Math.round(s.ascentM)} {t('common.climbUnit')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {selected && (
          <Review
            key={selected.id}
            sub={selected}
            onDecided={() => {
              reload();
            }}
          />
        )}
      </div>
    </div>
  );
}
