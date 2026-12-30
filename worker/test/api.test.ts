import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/index';

/** Mocked Strava + swisstopo. Records every call. */
function mockUpstream() {
  const calls: { url: string; method: string; body?: unknown; auth?: string | null }[] = [];
  let uploadPolls = 0;
  let tokenCounter = 0;
  const fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    const auth = new Headers(init.headers).get('Authorization');
    if (u.pathname === '/oauth/token') {
      const p = new URLSearchParams(String(init.body));
      calls.push({ url, method, body: Object.fromEntries(p), auth });
      tokenCounter++;
      return Response.json({
        token_type: 'Bearer',
        access_token: `access-${tokenCounter}`,
        refresh_token: `refresh-${tokenCounter}`,
        expires_at: Math.floor(Date.now() / 1000) + 21600,
        expires_in: 21600,
        ...(p.get('grant_type') === 'authorization_code'
          ? { athlete: { id: 4242, firstname: 'Mario', lastname: 'Muster' } }
          : {}),
      });
    }
    if (u.pathname === '/api/v3/uploads' && method === 'POST') {
      const fd = init.body as FormData;
      const file = fd.get('file') as File;
      calls.push({
        url,
        method,
        auth,
        body: {
          data_type: fd.get('data_type'),
          trainer: fd.get('trainer'),
          external_id: fd.get('external_id'),
          name: fd.get('name'),
          size: file.size,
        },
      });
      return Response.json(
        {
          id: 123,
          id_str: '123',
          external_id: fd.get('external_id'),
          error: null,
          status: 'Your activity is still being processed.',
          activity_id: null,
        },
        { status: 201 },
      );
    }
    if (u.pathname === '/api/v3/uploads/123') {
      calls.push({ url, method, auth });
      uploadPolls++;
      return Response.json(
        uploadPolls < 2
          ? { id: 123, error: null, status: 'Your activity is still being processed.', activity_id: null }
          : { id: 123, error: null, status: 'Your activity is ready.', activity_id: 987654 },
      );
    }
    if (u.pathname === '/api/v3/uploads/124') {
      const slot = (n: number, type = 'image/jpeg') => ({
        uri: `https://photos.example/${n}?sig=x`,
        method: 'PUT',
        header: { 'Content-Type': type },
        max_size: 1000,
      });
      return Response.json({
        id: 124,
        error: null,
        status: 'Your activity is ready.',
        activity_id: 5,
        photo_metadata: [slot(1), slot(9, 'video/mp4'), slot(2)],
      });
    }
    if (u.hostname === 'photos.example') {
      calls.push({ url, method, auth, body: [...(init.body as Uint8Array)] });
      return new Response(null, { status: 200 });
    }
    if (u.pathname === '/oauth/deauthorize') {
      calls.push({ url, method });
      return Response.json({ access_token: 'x' });
    }
    if (u.hostname === 'api3.geo.admin.ch') {
      calls.push({ url, method, body: init.body });
      return Response.json([{ dist: 0, alts: { COMB: 555.5 }, easting: 2600000, northing: 1200000 }], {
        status: 203,
      });
    }
    return new Response('unexpected', { status: 500 });
  };
  return { fetch, calls };
}

let up: ReturnType<typeof mockUpstream>;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  up = mockUpstream();
  app = createApp({ fetch: up.fetch });
});

const req = (path: string, init: RequestInit = {}) => app.request(`http://localhost:5173${path}`, init, env);

function cookiesFrom(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of res.headers.getSetCookie()) {
    const [kv] = c.split(';');
    const i = kv!.indexOf('=');
    out[kv!.slice(0, i)] = kv!.slice(i + 1);
  }
  return out;
}

async function login(): Promise<string> {
  const start = await req('/api/auth/strava/login');
  const state = new URL(start.headers.get('Location')!).searchParams.get('state')!;
  const stateCookie = cookiesFrom(start).velostube_oauth_state!;
  const cb = await req(`/api/auth/strava/callback?code=abc&state=${state}&scope=read,activity:write`, {
    headers: { Cookie: `velostube_oauth_state=${stateCookie}` },
  });
  expect(cb.status).toBe(302);
  expect(cb.headers.get('Location')).toBe('http://localhost:5173/einstellungen?login=ok');
  return `velostube_session=${cookiesFrom(cb).velostube_session}`;
}

describe('Strava OAuth login', () => {
  it('redirects to Strava with the right scopes and a CSRF state cookie', async () => {
    const res = await req('/api/auth/strava/login');
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get('Location')!);
    expect(loc.origin + loc.pathname).toBe('https://www.strava.com/oauth/authorize');
    expect(loc.searchParams.get('scope')).toBe('activity:write,read');
    expect(loc.searchParams.get('client_id')).toBe('test-client');
    expect(loc.searchParams.get('redirect_uri')).toBe('http://localhost:5173/api/auth/strava/callback');
    const setCookie = res.headers.getSetCookie().join(';');
    expect(setCookie).toContain('velostube_oauth_state=');
    expect(setCookie).toContain('HttpOnly');
  });

  it('exchanges the code, stores encrypted tokens, sets a signed HttpOnly session', async () => {
    const cookie = await login();
    const tokenCall = up.calls.find((c) => c.url.endsWith('/oauth/token'))!;
    expect(tokenCall.body).toMatchObject({
      grant_type: 'authorization_code',
      code: 'abc',
      client_id: 'test-client',
      client_secret: 'test-secret',
    });
    const row = await env.DB.prepare('SELECT * FROM strava_tokens WHERE user_id = ?1')
      .bind('strava:4242')
      .first<{ access_token_enc: string }>();
    expect(row).not.toBeNull();
    expect(row!.access_token_enc).not.toContain('access-1'); // encrypted at rest
    const me = await req('/api/me', { headers: { Cookie: cookie } });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ id: 'strava:4242', name: 'Mario M.', stravaConnected: true });
  });

  it('rejects a mismatching state and missing session', async () => {
    const res = await req('/api/auth/strava/callback?code=abc&state=forged&scope=activity:write', {
      headers: { Cookie: 'velostube_oauth_state=bogus' },
    });
    expect(res.headers.get('Location')).toContain('login=state');
    expect((await req('/api/me')).status).toBe(401);
    expect((await req('/api/me', { headers: { Cookie: 'velostube_session=forged.sig' } })).status).toBe(401);
  });
});

describe('sync (last-write-wins)', () => {
  it('keeps the newer version and returns server changes since a timestamp', async () => {
    const cookie = await login();
    const post = (body: unknown) =>
      req('/api/sync', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    let r = await post({
      since: 0,
      workouts: [{ id: 'w1', name: 'Neu', updatedAt: 200, steps: [] }],
      settings: { value: { ftp: 260 }, updatedAt: 200 },
    });
    expect(r.status).toBe(200);
    // an older edit from another device must not overwrite
    r = await post({
      since: 0,
      workouts: [{ id: 'w1', name: 'Alt', updatedAt: 100, steps: [] }],
      settings: { value: { ftp: 200 }, updatedAt: 100 },
    });
    const body = (await r.json()) as { workouts: { name: string }[]; settings: { value: { ftp: number } } };
    expect(body.workouts).toHaveLength(1);
    expect(body.workouts[0]!.name).toBe('Neu');
    expect(body.settings.value.ftp).toBe(260);
    // tombstones sync too
    r = await post({
      since: 150,
      plans: [
        { id: 'p1', date: '2026-11-02', workoutId: 'w1', status: 'planned', updatedAt: 300, deleted: true },
      ],
    });
    const b2 = (await r.json()) as { plans: { deleted: boolean }[]; workouts: unknown[] };
    expect(b2.plans[0]!.deleted).toBe(true);
    expect(b2.workouts).toHaveLength(1); // updated_at 200 > since 150
  });

  it('requires a session', async () => {
    expect((await req('/api/sync', { method: 'POST', body: '{}' })).status).toBe(401);
  });
});

describe('Strava upload', () => {
  it('uploads the FIT (data_type fit, no trainer flag, external_id) and polls until an activity id exists', async () => {
    const cookie = await login();
    await req('/api/sync', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        since: 0,
        rides: [{ id: 'ride-1', startedAt: 1, updatedAt: 5, strava: { state: 'none' } }],
      }),
    });
    const fit = new Uint8Array(2000).fill(7);
    const res = await req('/api/strava/upload?rideId=ride-1&name=Testfahrt', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: fit,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: 123, activity_id: null });
    const upload = up.calls.find((c) => c.url.endsWith('/api/v3/uploads'))!;
    expect(upload.auth).toBe('Bearer access-1');
    expect(upload.body).toMatchObject({
      data_type: 'fit',
      trainer: null,
      external_id: 'ride-1',
      name: 'Testfahrt',
      size: 2000,
    });
    expect(await env.BUCKET.get('fit/strava:4242/ride-1.fit')).not.toBeNull();
    const p1 = (await (
      await req('/api/strava/upload/123?rideId=ride-1', { headers: { Cookie: cookie } })
    ).json()) as { activity_id: number | null };
    expect(p1.activity_id).toBeNull();
    const p2 = (await (
      await req('/api/strava/upload/123?rideId=ride-1', { headers: { Cookie: cookie } })
    ).json()) as { activity_id: number | null };
    expect(p2.activity_id).toBe(987654);
    const ride = await env.DB.prepare('SELECT strava_activity_id FROM rides WHERE id = ?1')
      .bind('ride-1')
      .first<{ strava_activity_id: number }>();
    expect(ride!.strava_activity_id).toBe(987654);
  });

  const sendPhotos = (cookie: string, uploadId: number, photos: number[][]) => {
    const body = new FormData();
    photos.forEach((p, i) => body.append('photo', new Blob([new Uint8Array(p)]), `${i}.jpg`));
    return req(`/api/strava/upload/${uploadId}/photos`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body,
    });
  };

  it('puts the pictures into the photo slots Strava offers, without exposing their addresses', async () => {
    const cookie = await login();
    const st = await (await req('/api/strava/upload/124', { headers: { Cookie: cookie } })).json();
    expect(st).toEqual({
      id: 124,
      status: 'Your activity is ready.',
      error: null,
      activity_id: 5,
      photo_slots: 2,
    });
    const res = await sendPhotos(cookie, 124, [
      [0xff, 0xd8, 1],
      [0xff, 0xd8, 2],
      [0xff, 0xd8, 3],
    ]);
    expect(await res.json()).toEqual({ uploaded: 2 });
    const puts = up.calls.filter((c) => c.url.startsWith('https://photos.example/'));
    expect(puts.map((c) => c.url).sort()).toEqual([
      'https://photos.example/1?sig=x',
      'https://photos.example/2?sig=x',
    ]);
    expect(puts.every((c) => c.method === 'PUT' && !c.auth)).toBe(true);
    expect(puts.find((c) => c.url.includes('/2?'))!.body).toEqual([0xff, 0xd8, 2]);
  });

  it('sends no pictures when Strava offers no slots, and only takes JPEGs', async () => {
    const cookie = await login();
    expect(await (await sendPhotos(cookie, 123, [[0xff, 0xd8, 1]])).json()).toEqual({ uploaded: 0 });
    expect((await sendPhotos(cookie, 124, [[1, 2, 3]])).status).toBe(400);
    expect((await sendPhotos('', 124, [[0xff, 0xd8, 1]])).status).toBe(401);
  });

  it('refreshes an expired access token first', async () => {
    const cookie = await login();
    await env.DB.prepare('UPDATE strava_tokens SET expires_at = 1').run();
    await req('/api/strava/upload?rideId=ride-2', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: new Uint8Array(100),
    });
    const refresh = up.calls.filter((c) => c.url.endsWith('/oauth/token'))[1]!;
    expect(refresh.body).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'refresh-1' });
    const upload = up.calls.find((c) => c.url.endsWith('/api/v3/uploads'))!;
    expect(upload.auth).toBe('Bearer access-2');
  });
});

describe('Strava webhook (deauthorization)', () => {
  it('answers the subscription challenge only with the verify token', async () => {
    const ok = await req(
      '/api/strava/webhook?hub.mode=subscribe&hub.challenge=15f7d1a9&hub.verify_token=test-verify',
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ 'hub.challenge': '15f7d1a9' });
    const bad = await req('/api/strava/webhook?hub.mode=subscribe&hub.challenge=x&hub.verify_token=wrong');
    expect(bad.status).toBe(403);
  });

  it('deletes the tokens on deauthorization', async () => {
    await login();
    const res = await req('/api/strava/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aspect_type: 'update',
        event_time: 1,
        object_id: 4242,
        object_type: 'athlete',
        owner_id: 4242,
        subscription_id: 1,
        updates: { authorized: 'false' },
      }),
    });
    expect(res.status).toBe(200);
    expect(await env.DB.prepare('SELECT * FROM strava_tokens').first()).toBeNull();
  });
});

describe('R2 routes and the elevation proxy', () => {
  it('stores and serves processed routes for logged-in riders', async () => {
    const cookie = await login();
    const put = await req('/api/routes/route-abc', {
      method: 'PUT',
      headers: { Cookie: cookie },
      body: JSON.stringify({ id: 'route-abc', points: [] }),
    });
    expect(put.status).toBe(200);
    const get = await req('/api/routes/route-abc', { headers: { Cookie: cookie } });
    expect(await get.json()).toEqual({ id: 'route-abc', points: [] });
    expect((await req('/api/routes/route-abc')).status).toBe(401);
  });

  it('proxies swisstopo profile requests', async () => {
    const res = await req('/api/elevation?sr=2056&nb_points=2', {
      method: 'POST',
      body: '{"type":"LineString","coordinates":[[2600000,1200000],[2600100,1200000]]}',
    });
    expect(res.status).toBe(203);
    const call = up.calls.find((c) => c.url.startsWith('https://api3.geo.admin.ch'))!;
    expect(call.url).toBe('https://api3.geo.admin.ch/rest/services/profile.json?sr=2056&nb_points=2');
    expect(call.body).toContain('LineString');
  });
});
