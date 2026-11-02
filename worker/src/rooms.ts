import type { Context, Hono } from 'hono';
import { isValidRoomCode, ROOM_CODE_ALPHABET, type RouteRef } from '@velostube/shared';
import type { Env } from './env';

type AppEnv = { Bindings: Env; Variables: { userId: string } };
type Mw = (c: Context<AppEnv>, next: () => Promise<void>) => Promise<Response | void>;

export function newRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => ROOM_CODE_ALPHABET[b % ROOM_CODE_ALPHABET.length]).join('');
}

function stub(env: Env, code: string): DurableObjectStub {
  return env.ROOMS.get(env.ROOMS.idFromName(code));
}

async function displayName(env: Env, uid: string): Promise<string> {
  const u = await env.DB.prepare('SELECT display_name FROM users WHERE id = ?1')
    .bind(uid)
    .first<{ display_name: string }>();
  return u?.display_name ?? 'Fahrer';
}

/** Multiplayer room routes (SPEC §12.1). */
export function roomRoutes(app: Hono<AppEnv>, auth: Mw): void {
  app.post('/api/rooms', auth, async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { route?: RouteRef };
    const route = body.route ?? null;
    if (!route?.hash || !/^[\w-]{1,80}$/.test(route.hash)) return c.json({ error: 'no_route' }, 400);
    const code = newRoomCode();
    const res = await stub(c.env, code).fetch('https://room/init', {
      method: 'POST',
      body: JSON.stringify({ code, hostId: c.get('userId'), route }),
    });
    await c.env.DB.prepare(
      'INSERT OR IGNORE INTO rooms (code, host_user_id, route_id, created_at) VALUES (?1, ?2, ?3, ?4)',
    )
      .bind(code, c.get('userId'), route.hash, Date.now())
      .run();
    return c.json({ code, lobby: await res.json() });
  });

  app.get('/api/rooms/:code', auth, async (c) => {
    const code = (c.req.param('code') ?? '').toUpperCase();
    if (!isValidRoomCode(code)) return c.json({ error: 'not_found' }, 404);
    const res = await stub(c.env, code).fetch('https://room/info');
    return new Response(res.body, { status: res.status, headers: { 'Content-Type': 'application/json' } });
  });

  app.get('/api/rooms/:code/ws', auth, async (c) => {
    const code = (c.req.param('code') ?? '').toUpperCase();
    if (!isValidRoomCode(code)) return c.json({ error: 'not_found' }, 404);
    if (c.req.header('Upgrade') !== 'websocket') return c.json({ error: 'expected websocket' }, 426);
    const uid = c.get('userId');
    const headers = new Headers(c.req.raw.headers);
    headers.set('X-VeloStube-User', uid);
    headers.set('X-VeloStube-Name', encodeURIComponent(await displayName(c.env, uid)));
    return stub(c.env, code).fetch(new Request('https://room/ws', { headers }));
  });
}
