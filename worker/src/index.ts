import { Hono, type Context } from 'hono';
import type { Env } from './env';
import {
  cookieHeader,
  readCookie,
  SESSION_COOKIE,
  SESSION_TTL_SEC,
  signValue,
  STATE_COOKIE,
  verifyValue,
  type SessionPayload,
} from './auth';
import {
  authorizeUrl,
  deauthorize,
  deleteTokensForAthlete,
  exchangeCode,
  getAccessToken,
  getUpload,
  storeTokens,
  uploadFit,
  type Fetcher,
  photoSlots,
  publicStatus,
  putPhotos,
} from './strava';
import { handleSync, type SyncRequest } from './sync';
import { roomRoutes } from './rooms';
import { isAdmin, submissionRoutes } from './submissions';

export { Room } from './room';

export interface Deps {
  fetch: Fetcher;
}

type AppEnv = { Bindings: Env; Variables: { userId: string } };

const SWISSTOPO_PROFILE = 'https://api3.geo.admin.ch/rest/services/profile.json';

function isSecure(c: Context<AppEnv>): boolean {
  return new URL(c.req.url).protocol === 'https:' || (c.env.APP_ORIGIN ?? '').startsWith('https:');
}

function appOrigin(c: Context<AppEnv>): string {
  return c.env.APP_ORIGIN || new URL(c.req.url).origin;
}

export async function sessionUser(c: Context<AppEnv>): Promise<string | null> {
  const secret = c.env.SESSION_SECRET;
  if (!secret) return null;
  const p = await verifyValue<SessionPayload>(readCookie(c.req.header('Cookie'), SESSION_COOKIE), secret);
  return p?.uid ?? null;
}

/** Two pictures of a ride are well below 2 MB. */
const MAX_PHOTOS_BYTES = 12 * 1024 * 1024;

export function createApp(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const f: Fetcher = (u, i) => deps.fetch(u, i);

  app.get('/api/health', (c) => c.json({ ok: true, service: 'velostube-api', time: Date.now() }));

  // ---- Strava OAuth (SPEC §11.1) ----
  app.get('/api/auth/strava/login', async (c) => {
    if (!c.env.STRAVA_CLIENT_ID || !c.env.SESSION_SECRET)
      return c.text('Strava ist nicht konfiguriert (STRAVA_CLIENT_ID / SESSION_SECRET fehlen).', 503);
    const state = crypto.randomUUID();
    const signed = await signValue({ state, exp: Math.floor(Date.now() / 1000) + 600 }, c.env.SESSION_SECRET);
    const redirectUri = `${appOrigin(c)}/api/auth/strava/callback`;
    c.header('Set-Cookie', cookieHeader(STATE_COOKIE, signed, { maxAge: 600, secure: isSecure(c) }));
    return c.redirect(authorizeUrl(c.env, redirectUri, state), 302);
  });

  app.get('/api/auth/strava/callback', async (c) => {
    const secret = c.env.SESSION_SECRET;
    if (!secret) return c.text('not configured', 503);
    const { code, state, scope, error } = c.req.query();
    const back = (q: string) => c.redirect(`${appOrigin(c)}/einstellungen?login=${q}`, 302);
    if (error) return back('denied');
    const saved = await verifyValue<{ state: string; exp: number }>(
      readCookie(c.req.header('Cookie'), STATE_COOKIE),
      secret,
    );
    if (!saved || !state || saved.state !== state || !code) return back('state');
    if (!(scope ?? '').includes('activity:write')) return back('scope');
    let t;
    try {
      t = await exchangeCode(c.env, f, code);
    } catch {
      return back('exchange');
    }
    if (!t.athlete?.id) return back('athlete');
    const uid = `strava:${t.athlete.id}`;
    const name =
      [t.athlete.firstname, t.athlete.lastname ? `${t.athlete.lastname.charAt(0)}.` : '']
        .filter(Boolean)
        .join(' ') || 'Fahrer';
    const now = Date.now();
    await c.env.DB.prepare(
      `INSERT INTO users (id, strava_athlete_id, display_name, avatar_url, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5)
       ON CONFLICT(id) DO UPDATE SET display_name = ?3, avatar_url = ?4, updated_at = ?5`,
    )
      .bind(uid, t.athlete.id, name, t.athlete.profile_medium ?? null, now)
      .run();
    await storeTokens(c.env, uid, t, scope ?? '');
    const session = await signValue({ uid, exp: Math.floor(now / 1000) + SESSION_TTL_SEC }, secret);
    c.header(
      'Set-Cookie',
      cookieHeader(SESSION_COOKIE, session, { maxAge: SESSION_TTL_SEC, secure: isSecure(c) }),
      { append: true },
    );
    c.header('Set-Cookie', cookieHeader(STATE_COOKIE, '', { maxAge: 0, secure: isSecure(c) }), {
      append: true,
    });
    return back('ok');
  });

  /**
   * Dev-only login (no Strava needed) for local multiplayer tests. Requires DEV_LOGIN=1 *and* a localhost host,
   * so it can never be used on a deployed Worker.
   */
  app.post('/api/auth/dev-login', async (c) => {
    const host = new URL(c.req.url).hostname;
    if (c.env.DEV_LOGIN !== '1' || !['localhost', '127.0.0.1'].includes(host) || !c.env.SESSION_SECRET) {
      return c.json({ error: 'not_found' }, 404);
    }
    const body = (await c.req.json().catch(() => ({}))) as { name?: string };
    const name = (body.name ?? 'Testfahrer').slice(0, 40);
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'rider';
    const uid = `dev:${slug}`;
    const now = Date.now();
    await c.env.DB.prepare(
      `INSERT INTO users (id, strava_athlete_id, display_name, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)
       ON CONFLICT(id) DO UPDATE SET display_name = ?3, updated_at = ?4`,
    )
      .bind(uid, -Math.floor(Math.random() * 1e9) - 1, name, now)
      .run();
    const session = await signValue(
      { uid, exp: Math.floor(now / 1000) + SESSION_TTL_SEC },
      c.env.SESSION_SECRET,
    );
    c.header('Set-Cookie', cookieHeader(SESSION_COOKIE, session, { maxAge: SESSION_TTL_SEC, secure: false }));
    return c.json({ id: uid, name });
  });

  app.post('/api/auth/logout', (c) => {
    c.header('Set-Cookie', cookieHeader(SESSION_COOKIE, '', { maxAge: 0, secure: isSecure(c) }));
    return c.json({ ok: true });
  });

  // Everything below requires a session.
  const auth = async (c: Context<AppEnv>, next: () => Promise<void>) => {
    const uid = await sessionUser(c);
    if (!uid) return c.json({ error: 'unauthorized' }, 401);
    c.set('userId', uid);
    await next();
  };

  app.get('/api/me', auth, async (c) => {
    const u = await c.env.DB.prepare(
      'SELECT id, display_name, avatar_url, strava_athlete_id FROM users WHERE id = ?1',
    )
      .bind(c.get('userId'))
      .first<{ id: string; display_name: string; avatar_url: string | null; strava_athlete_id: number }>();
    if (!u) return c.json({ error: 'unauthorized' }, 401);
    const tok = await c.env.DB.prepare('SELECT 1 AS ok FROM strava_tokens WHERE user_id = ?1')
      .bind(u.id)
      .first();
    return c.json({
      id: u.id,
      name: u.display_name,
      avatarUrl: u.avatar_url,
      athleteId: u.strava_athlete_id,
      stravaConnected: !!tok,
      admin: isAdmin(c.env, u.id),
    });
  });

  /** Disconnect Strava (deauthorize at Strava, delete tokens, end the session). */
  app.post('/api/auth/strava/disconnect', auth, async (c) => {
    const uid = c.get('userId');
    const token = await getAccessToken(c.env, f, uid).catch(() => null);
    if (token) await deauthorize(c.env, f, token).catch(() => undefined);
    await c.env.DB.prepare('DELETE FROM strava_tokens WHERE user_id = ?1').bind(uid).run();
    c.header('Set-Cookie', cookieHeader(SESSION_COOKIE, '', { maxAge: 0, secure: isSecure(c) }));
    return c.json({ ok: true });
  });

  // ---- Sync (SPEC §13): last-write-wins by updatedAt ----
  app.post('/api/sync', auth, async (c) => {
    const body = (await c.req.json()) as SyncRequest;
    return c.json(await handleSync(c.env, c.get('userId'), body));
  });

  // ---- R2 files ----
  app.put('/api/routes/:id', auth, async (c) => {
    const id = c.req.param('id') ?? '';
    if (!/^[\w-]{1,80}$/.test(id)) return c.json({ error: 'bad id' }, 400);
    const body = await c.req.arrayBuffer();
    if (body.byteLength > 20 * 1024 * 1024) return c.json({ error: 'too large' }, 413);
    await c.env.BUCKET.put(`routes/${id}.json`, body, { httpMetadata: { contentType: 'application/json' } });
    return c.json({ ok: true, key: `routes/${id}.json` });
  });

  /** Processed routes are content-addressed and shared with room members (any logged-in rider). */
  app.get('/api/routes/:id', auth, async (c) => {
    const obj = await c.env.BUCKET.get(`routes/${c.req.param('id')}.json`);
    if (!obj) return c.json({ error: 'not found' }, 404);
    return new Response(obj.body, {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=86400' },
    });
  });

  app.put('/api/rides/:id/fit', auth, async (c) => {
    const rideId = c.req.param('id') ?? '';
    const key = `fit/${c.get('userId')}/${rideId}.fit`;
    await c.env.BUCKET.put(key, await c.req.arrayBuffer(), {
      httpMetadata: { contentType: 'application/octet-stream' },
    });
    await c.env.DB.prepare('UPDATE rides SET r2_key = ?1 WHERE user_id = ?2 AND id = ?3')
      .bind(key, c.get('userId'), rideId)
      .run();
    return c.json({ ok: true, key });
  });

  app.get('/api/rides/:id/fit', auth, async (c) => {
    const obj = await c.env.BUCKET.get(`fit/${c.get('userId')}/${c.req.param('id')}.fit`);
    if (!obj) return c.json({ error: 'not found' }, 404);
    return new Response(obj.body, { headers: { 'Content-Type': 'application/octet-stream' } });
  });

  // ---- Strava upload (SPEC §11.2) ----
  app.post('/api/strava/upload', auth, async (c) => {
    const uid = c.get('userId');
    const rideId = c.req.query('rideId') ?? '';
    if (!/^[\w-]{1,80}$/.test(rideId)) return c.json({ error: 'bad rideId' }, 400);
    const fit = new Uint8Array(await c.req.arrayBuffer());
    if (fit.length < 14) return c.json({ error: 'empty FIT' }, 400);
    const token = await getAccessToken(c.env, f, uid);
    if (!token) return c.json({ error: 'strava_not_connected' }, 409);
    await c.env.BUCKET.put(`fit/${uid}/${rideId}.fit`, fit);
    try {
      const st = await uploadFit(c.env, f, token, fit, {
        name: c.req.query('name') ?? 'VeloStube',
        description: c.req.query('description') ?? 'Indoor ride with VeloStube',
        externalId: rideId,
      });
      return c.json(publicStatus(st));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
    }
  });

  app.get('/api/strava/upload/:uploadId', auth, async (c) => {
    const uid = c.get('userId');
    const token = await getAccessToken(c.env, f, uid);
    if (!token) return c.json({ error: 'strava_not_connected' }, 409);
    const st = await getUpload(c.env, f, token, Number(c.req.param('uploadId')));
    const rideId = c.req.query('rideId');
    if (st.activity_id && rideId) {
      await c.env.DB.prepare('UPDATE rides SET strava_activity_id = ?1 WHERE user_id = ?2 AND id = ?3')
        .bind(st.activity_id, uid, rideId)
        .run();
    }
    return c.json(publicStatus(st));
  });

  // Pictures of the ride. The addresses come from Strava here, never from the caller.
  app.post('/api/strava/upload/:uploadId/photos', auth, async (c) => {
    if (Number(c.req.header('Content-Length') ?? 0) > MAX_PHOTOS_BYTES)
      return c.json({ error: 'too large' }, 413);
    const token = await getAccessToken(c.env, f, c.get('userId'));
    if (!token) return c.json({ error: 'strava_not_connected' }, 409);
    const files = (await c.req.formData()).getAll('photo') as unknown as (File | string)[];
    const photos = await Promise.all(
      files
        .filter((p): p is File => typeof p !== 'string')
        .slice(0, 5)
        .map(async (p) => new Uint8Array(await p.arrayBuffer())),
    );
    if (!photos.length || photos.some((p) => p[0] !== 0xff || p[1] !== 0xd8))
      return c.json({ error: 'not a JPEG' }, 400);
    const st = await getUpload(c.env, f, token, Number(c.req.param('uploadId')));
    return c.json({ uploaded: await putPhotos(f, photoSlots(st), photos) });
  });

  // ---- Strava webhook (SPEC §11.3) ----
  app.get('/api/strava/webhook', (c) => {
    const mode = c.req.query('hub.mode');
    const token = c.req.query('hub.verify_token');
    const challenge = c.req.query('hub.challenge');
    if (
      mode === 'subscribe' &&
      challenge &&
      c.env.STRAVA_VERIFY_TOKEN &&
      token === c.env.STRAVA_VERIFY_TOKEN
    ) {
      return c.json({ 'hub.challenge': challenge });
    }
    return c.json({ error: 'forbidden' }, 403);
  });

  app.post('/api/strava/webhook', async (c) => {
    const ev = (await c.req.json().catch(() => null)) as {
      object_type?: string;
      aspect_type?: string;
      owner_id?: number;
      updates?: Record<string, string>;
    } | null;
    if (
      ev?.object_type === 'athlete' &&
      ev.updates?.authorized === 'false' &&
      typeof ev.owner_id === 'number'
    ) {
      // Deauthorization: delete the athlete's tokens (Strava API terms).
      await deleteTokensForAthlete(c.env, ev.owner_id);
    }
    return c.json({ ok: true });
  });

  // ---- swisstopo elevation proxy (fallback for CORS/network problems) ----
  const proxy = async (c: Context<AppEnv>) => {
    const u = new URL(c.req.url);
    const target = `${SWISSTOPO_PROFILE}${u.search}`;
    const init: RequestInit = { method: c.req.method };
    if (c.req.method === 'POST') {
      init.body = await c.req.text();
      init.headers = { 'Content-Type': 'application/json' };
    }
    const res = await f(target, init);
    return new Response(res.body, {
      status: res.status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' },
    });
  };
  app.get('/api/elevation', proxy);
  app.post('/api/elevation', proxy);

  // ---- Multiplayer rooms (P7) ----
  roomRoutes(app, auth);

  // ---- Public routes proposed by riders (P10) ----
  submissionRoutes(app, auth);

  return app;
}

const app = createApp({ fetch: (u, i) => fetch(u, i) });
export default app;
