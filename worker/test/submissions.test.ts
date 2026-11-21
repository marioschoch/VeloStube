import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/index';
import { MAX_TERRAIN_BYTES, parseMeta, SUBMISSIONS_PER_DAY } from '../src/submissions';

const sent: { to: unknown; from: unknown; subject: string; text?: string }[] = [];
const testEnv = {
  ...env,
  ADMIN_USER_IDS: 'dev:admin',
  ADMIN_EMAIL: 'admin@example.com',
  MAIL_FROM: 'routen@example.com',
  EMAIL: {
    send: async (m: { to: unknown; from: unknown; subject: string; text?: string }) => {
      sent.push(m);
      return { messageId: 'x' };
    },
  },
};

let app: ReturnType<typeof createApp>;
beforeEach(() => {
  sent.length = 0;
  app = createApp({ fetch: () => Promise.reject(new Error('no upstream in this test')) });
});

const req = (path: string, init: RequestInit = {}) =>
  app.request(`http://localhost:5173${path}`, init, testEnv);

async function login(name: string): Promise<string> {
  const res = await req('/api/auth/dev-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  expect(res.status).toBe(200);
  const c = res.headers.getSetCookie()[0]!.split(';')[0]!;
  return c;
}

const meta = (routeId: string, extra: Record<string, unknown> = {}) => ({
  routeId,
  name: 'Test Pass',
  note: 'schöne Strecke',
  distanceM: 12_345,
  ascentM: 678,
  startLat: 47.1,
  startLon: 8.5,
  ...extra,
});

function form(m: unknown, routeBody = '{"id":"x","points":[]}'.padEnd(200, ' '), terrainSize = 4000) {
  const fd = new FormData();
  fd.set('meta', JSON.stringify(m));
  fd.set('route', new File([routeBody], 'route.json', { type: 'application/json' }));
  fd.set('terrain', new File([new Uint8Array(terrainSize)], 'terrain.bin'));
  return fd;
}

const submit = (cookie: string, fd: FormData) =>
  req('/api/route-submissions', { method: 'POST', headers: { Cookie: cookie }, body: fd });

describe('route submissions', () => {
  it('validates metadata', () => {
    expect(parseMeta(meta('route-abc'))).toMatchObject({ name: 'Test Pass', distanceM: 12_345 });
    expect(parseMeta(meta('bad id!'))).toBe('bad_route_id');
    expect(parseMeta(meta('r', { name: 'x' }))).toBe('bad_name');
    expect(parseMeta(meta('r', { distanceM: 10 }))).toBe('bad_distance');
    expect(parseMeta(meta('r', { startLat: 52.5, startLon: 13.4 }))).toBe('outside_switzerland');
  });

  it('requires a login', async () => {
    expect((await submit('', form(meta('route-a')))).status).toBe(401);
  });

  it('stores a proposal, e-mails the admin, and the admin can approve it for everyone', async () => {
    const rider = await login('Rita');
    const res = await submit(rider, form(meta('route-one')));
    expect(res.status).toBe(201);
    const { id, notified } = (await res.json()) as { id: string; notified: boolean };
    expect(notified).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('admin@example.com');
    expect(sent[0]!.subject).toContain('Test Pass');
    expect(sent[0]!.text).toContain(`/admin/routen?id=${id}`);
    expect(sent[0]!.text).toContain('Rita');

    // the same route cannot be proposed twice while it is pending
    expect((await submit(rider, form(meta('route-one')))).status).toBe(409);

    // not public yet; the rider sees it as pending
    let pub = (await (await req('/api/public-routes')).json()) as { routes: { id: string; name: string }[] };
    expect(pub.routes.map((r) => r.id)).not.toContain(id);
    expect((await req(`/api/public-routes/${id}/route`)).status).toBe(404);
    const mine = (await (
      await req('/api/route-submissions/mine', { headers: { Cookie: rider } })
    ).json()) as {
      submissions: { id: string; status: string }[];
    };
    expect(mine.submissions.find((s) => s.id === id)?.status).toBe('pending');

    // riders cannot use the admin API
    expect((await req('/api/admin/route-submissions', { headers: { Cookie: rider } })).status).toBe(403);
    const me = (await (await req('/api/me', { headers: { Cookie: rider } })).json()) as { admin: boolean };
    expect(me.admin).toBe(false);

    const adminCookie = await login('Admin');
    const adminMe = (await (await req('/api/me', { headers: { Cookie: adminCookie } })).json()) as {
      admin: boolean;
    };
    expect(adminMe.admin).toBe(true);
    const list = (await (
      await req('/api/admin/route-submissions?status=pending', { headers: { Cookie: adminCookie } })
    ).json()) as { submissions: { id: string; userName: string; note: string }[] };
    const item = list.submissions.find((s) => s.id === id)!;
    expect(item.userName).toBe('Rita');
    expect(item.note).toBe('schöne Strecke');
    const file = await req(`/api/admin/route-submissions/${id}/route`, { headers: { Cookie: adminCookie } });
    expect(file.status).toBe(200);
    expect((await file.text()).startsWith('{"id"')).toBe(true);

    const dec = await req(`/api/admin/route-submissions/${id}/decision`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approve', name: 'Testpass (Rita)' }),
    });
    expect(dec.status).toBe(200);
    pub = (await (await req('/api/public-routes')).json()) as { routes: { id: string; name: string }[] };
    expect(pub.routes.find((r) => r.id === id)).toMatchObject({
      name: 'Testpass (Rita)',
      sourceRouteId: 'route-one',
    });
    const terrain = await req(`/api/public-routes/${id}/terrain`);
    expect(terrain.status).toBe(200);
    expect((await terrain.arrayBuffer()).byteLength).toBe(4000);

    // withdraw: no longer public
    await req(`/api/admin/route-submissions/${id}/decision`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'withdraw', reason: 'Start vor einem Wohnhaus' }),
    });
    expect((await req(`/api/public-routes/${id}/route`)).status).toBe(404);
    const mine2 = (await (
      await req('/api/route-submissions/mine', { headers: { Cookie: rider } })
    ).json()) as {
      submissions: { id: string; status: string; reason: string }[];
    };
    expect(mine2.submissions.find((s) => s.id === id)).toMatchObject({
      status: 'rejected',
      reason: 'Start vor einem Wohnhaus',
    });
  });

  it(`allows ${SUBMISSIONS_PER_DAY} proposals per rider and day`, async () => {
    const rider = await login('Viel Fahrer');
    for (let i = 0; i < SUBMISSIONS_PER_DAY; i++)
      expect((await submit(rider, form(meta(`route-limit-${i}`)))).status).toBe(201);
    const res = await submit(rider, form(meta('route-limit-extra')));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: 'limit', limit: SUBMISSIONS_PER_DAY });
  });

  it('rejects files that are too large or not a route', async () => {
    const rider = await login('Pia');
    expect((await submit(rider, form(meta('route-big'), undefined, MAX_TERRAIN_BYTES + 1))).status).toBe(413);
    expect((await submit(rider, form(meta('route-txt'), 'x'.repeat(300)))).status).toBe(400);
  });
});
