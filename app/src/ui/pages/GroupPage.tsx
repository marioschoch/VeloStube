import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { isValidRoomCode } from '@velostube/shared';
import { useAccount } from '@/store/account';
import { useDevices } from '@/store/devices';
import { api, ApiError } from '@/sync/api';
import { db } from '@/db/db';
import { DEFAULT_ROUTE_ID, getRoute } from '@/routes/library';
import { isBuiltinRouteId, loadBuiltinRoute } from '@/routes/builtin/load';
import { getPublicRoute, isPublicRouteId } from '@/routes/public';
import { RouteCourse } from '@/routes/course';
import type { ProcessedRoute } from '@/routes/model';
import { mp, useRoom } from '@/multiplayer/client';
import { startGroupRide } from '@/multiplayer/groupRide';
import { useRide } from '@/store/ride';
import { fmtNumber, tr, useT } from '@/ui/i18n';
import { RoutePicker } from '@/ui/components/RoutePicker';
import { ConnectWithStrava } from '@/ui/components/AccountCard';
import { PlayIcon } from '@/ui/components/Icons';

const isLocalhost = () => ['localhost', '127.0.0.1'].includes(location.hostname);

/** Dev-only login (Worker must run with DEV_LOGIN=1; only on localhost). */
function DevLogin() {
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const refresh = useAccount((s) => s.refresh);
  if (!isLocalhost()) return null;
  return (
    <div className="row">
      <input
        placeholder="Name (Dev-Login)"
        value={name}
        onChange={(e) => setName(e.target.value)}
        data-testid="dev-login-name"
      />
      <button
        onClick={async () => {
          try {
            await api.devLogin(name || 'Testfahrer');
            await refresh();
          } catch (e) {
            setErr(
              e instanceof ApiError && e.status === 404
                ? 'Dev-Login ist nicht aktiv (DEV_LOGIN=1).'
                : String(e),
            );
          }
        }}
        data-testid="dev-login"
      >
        Dev-Login (nur lokal)
      </button>
      {err && <span className="small zone-6">{err}</span>}
    </div>
  );
}

async function loadRoomRoute(hash: string): Promise<ProcessedRoute> {
  // Built-in routes ship with the app: every rider has them locally.
  const builtin = loadBuiltinRoute(hash);
  if (builtin) return builtin;
  // Public routes (and their terrain) come from the public listing, for every rider.
  if (isPublicRouteId(hash)) {
    const pub = await getPublicRoute(hash);
    if (pub) return pub;
  }
  const local = await db.routes.get(hash);
  if (local && !local.deleted) return local;
  const remote = await api.getRoute<ProcessedRoute>(hash);
  await db.routes.put({ ...remote, remoteKey: `routes/${hash}.json` });
  return remote;
}

export function GroupPage() {
  const t = useT();
  const { code: codeParam } = useParams();
  const status = useAccount((s) => s.status);
  if (status !== 'loggedIn') {
    return (
      <div className="grid">
        <h1>{t('group.title')}</h1>
        <div className="card grid">
          <p>{t('group.loginRequired')}</p>
          <div>
            <ConnectWithStrava />
          </div>
          <DevLogin />
        </div>
      </div>
    );
  }
  return codeParam ? <Lobby code={codeParam.toUpperCase()} /> : <CreateOrJoin />;
}

function CreateOrJoin() {
  const t = useT();
  const nav = useNavigate();
  const [routeId, setRouteId] = useState<string | null>(DEFAULT_ROUTE_ID);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setErr(null);
    try {
      const r = await getRoute(routeId);
      if (!r) throw new Error(tr('group.error.noRoute'));
      // Joiners download the processed route from R2 (built-in routes ship with the app).
      if (!isBuiltinRouteId(r.id) && !isPublicRouteId(r.id)) await api.putRoute(r.id, JSON.stringify(r));
      const res = await api.createRoom({
        hash: r.id,
        name: r.meta.name,
        distanceM: r.meta.distanceM,
        loop: r.meta.loop,
      });
      nav(`/join/${res.code}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid">
      <h1>{t('group.title')}</h1>
      <div className="grid cols-2">
        <div className="card grid">
          <h2>{t('group.create')}</h2>
          <RoutePicker value={routeId} onChange={setRouteId} />
          <button className="primary" disabled={busy} onClick={() => void create()} data-testid="room-create">
            {t('group.create')}
          </button>
          {err && <p className="notice err small">{err}</p>}
        </div>
        <div className="card grid">
          <h2>{t('group.join')}</h2>
          <input
            placeholder={t('group.code')}
            value={code}
            maxLength={6}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            style={{ fontSize: 24, letterSpacing: '0.2em' }}
            data-testid="room-code-input"
          />
          <button
            disabled={!isValidRoomCode(code)}
            onClick={() => nav(`/join/${code}`)}
            data-testid="room-join"
          >
            {t('group.join')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Lobby({ code }: { code: string }) {
  const t = useT();
  const nav = useNavigate();
  const room = useRoom();
  const me = useAccount((s) => s.me);
  const trainer = useDevices((s) => s.trainer);
  const [route, setRoute] = useState<ProcessedRoute | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  /** Optimistic ready state (the server lobby update follows a round-trip later). */
  const [readyLocal, setReadyLocal] = useState<boolean | null>(null);
  const started = useRef(false);

  useEffect(() => {
    let alive = true;
    started.current = false;
    (async () => {
      try {
        const info = await api.roomInfo(code);
        if (!info.route) throw new Error(tr('group.error.roomNoRoute'));
        const r = await loadRoomRoute(info.route.hash);
        if (!alive) return;
        setRoute(r);
        mp.connect(code);
      } catch (e) {
        setErr(
          e instanceof ApiError && e.status === 404
            ? tr('group.error.noRoom')
            : e instanceof Error
              ? e.message
              : String(e),
        );
      }
    })();
    return () => {
      alive = false;
      if (!started.current) mp.leave();
    };
  }, [code]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, []);

  // Start the local ride when the countdown ends (server clock).
  useEffect(() => {
    if (!route || started.current) return;
    const serverNow = mp.clock.serverNow(now);
    const due =
      room.phase === 'riding' ||
      (room.phase === 'countdown' && room.startAt !== null && serverNow >= room.startAt);
    if (due) {
      started.current = true;
      useRide.getState().setStage('3d');
      startGroupRide(new RouteCourse(route));
      nav('/fahren/live');
    }
  }, [now, room.phase, room.startAt, route, nav]);

  const myId = room.myId ?? me?.id;
  const mine = room.lobby.find((r) => r.id === myId);
  const isHost = !!myId && room.hostId === myId;
  const invite = `${location.origin}/join/${code}`;
  const secondsLeft = room.startAt
    ? Math.max(0, Math.ceil((room.startAt - mp.clock.serverNow(now)) / 1000))
    : null;

  if (err || room.error === 'room_full') {
    return (
      <div className="card">
        <p className="notice err">{room.error === 'room_full' ? t('group.full') : err}</p>
        <button onClick={() => nav('/gruppenfahrt')}>{t('common.back')}</button>
      </div>
    );
  }

  return (
    <div className="grid" data-testid="lobby">
      <div className="spread">
        <h1>
          {t('group.lobby')}{' '}
          <span className="mono" data-testid="room-code">
            {code}
          </span>
        </h1>
        <span className="badge">
          {room.status === 'open' ? t('common.connected') : t('common.connecting')}
        </span>
      </div>
      <div className="card row">
        <span className="dim">{t('group.invite')}:</span>
        <span className="mono small" data-testid="invite-link">
          {invite}
        </span>
        <button onClick={() => void navigator.clipboard?.writeText(invite)}>{t('group.copy')}</button>
      </div>
      {route && (
        <p className="dim">
          {route.meta.name} · {fmtNumber(route.meta.distanceM / 1000, 1)} km ·{' '}
          {Math.round(route.meta.ascentM)} {t('common.climbUnit')}
        </p>
      )}
      <div className="card">
        <h3>
          {t('group.riders')} ({room.lobby.length}/10)
        </h3>
        <table className="list" data-testid="lobby-riders">
          <tbody>
            {room.lobby.map((r) => (
              <tr key={r.id} data-testid={`lobby-${r.name}`}>
                <td>
                  <span
                    style={{
                      display: 'inline-block',
                      width: 12,
                      height: 12,
                      borderRadius: 6,
                      background: r.color,
                      marginRight: 8,
                    }}
                  />
                  {r.name} {r.host && <span className="badge">{t('group.host')}</span>}
                </td>
                <td>{r.connected ? '' : <span className="dim">{t('common.disconnected')}</span>}</td>
                <td>
                  {r.ready ? (
                    <span className="badge ok">{t('group.ready')}</span>
                  ) : (
                    <span className="badge">{t('group.notReady')}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card row">
        <span className={`badge ${trainer.state === 'connected' ? 'ok' : 'warn'}`}>
          {t('devices.trainer')}:{' '}
          {trainer.state === 'connected' ? t('common.connected') : t('common.disconnected')}
        </span>
        <label className="check">
          <input
            type="checkbox"
            checked={readyLocal ?? !!mine?.ready}
            onChange={(e) => {
              setReadyLocal(e.target.checked);
              mp.setReady(e.target.checked);
            }}
            data-testid="lobby-ready"
          />
          {t('group.ready')}
        </label>
        {isHost && room.phase === 'lobby' && (
          <button className="go big" onClick={() => mp.start()} data-testid="lobby-start">
            <PlayIcon />
            {t('group.startCountdown')}
          </button>
        )}
        {room.phase === 'countdown' && secondsLeft !== null && (
          <span className="metric" data-testid="lobby-countdown">
            <span className="value">{t('group.countdown', { s: secondsLeft })}</span>
          </span>
        )}
      </div>
    </div>
  );
}
