import { env, runDurableObjectAlarm, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { ServerMessage } from '@velostube/shared';

const BASE = 'http://localhost';

async function devLogin(name: string): Promise<string> {
  const res = await SELF.fetch(`${BASE}/api/auth/dev-login`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  expect(res.status).toBe(200);
  const sc = res.headers.get('Set-Cookie')!;
  return sc.split(';')[0]!;
}

interface Client {
  ws: WebSocket;
  msgs: ServerMessage[];
  send: (m: unknown) => void;
  next: <T extends ServerMessage['type']>(
    type: T,
    pred?: (m: Extract<ServerMessage, { type: T }>) => boolean,
  ) => Promise<Extract<ServerMessage, { type: T }>>;
}

async function connect(code: string, cookie: string): Promise<Client> {
  const res = await SELF.fetch(`${BASE}/api/rooms/${code}/ws`, {
    headers: { Upgrade: 'websocket', Cookie: cookie },
  });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  ws.accept();
  const msgs: ServerMessage[] = [];
  const waiters: (() => void)[] = [];
  ws.addEventListener('message', (e) => {
    msgs.push(JSON.parse(e.data as string) as ServerMessage);
    for (const w of waiters.splice(0)) w();
  });
  const next: Client['next'] = (type, pred) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), 3000);
      const check = () => {
        const idx = msgs.findIndex((m) => m.type === type && (!pred || pred(m as never)));
        if (idx >= 0) {
          clearTimeout(t);
          resolve(msgs.splice(idx, 1)[0] as never);
          return;
        }
        waiters.push(check);
      };
      check();
    });
  return { ws, msgs, send: (m) => ws.send(JSON.stringify(m)), next };
}

async function createRoom(cookie: string): Promise<string> {
  const res = await SELF.fetch(`${BASE}/api/rooms`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ route: { hash: 'demo-emmental', name: 'Demo', distanceM: 12000, loop: true } }),
  });
  expect(res.status).toBe(200);
  const { code } = (await res.json()) as { code: string };
  expect(code).toMatch(/^[A-Z2-9]{6}$/);
  return code;
}

describe('multiplayer room (Durable Object)', () => {
  it('dev-login only works on localhost', async () => {
    const res = await SELF.fetch('https://velostube.example.ch/api/auth/dev-login', {
      method: 'POST',
      body: '{}',
    });
    expect(res.status).toBe(404);
  });

  it('lobby → host-only start → 10 s countdown → riding with 10 Hz state broadcasts', async () => {
    const hostCookie = await devLogin('Anna');
    const code = await createRoom(hostCookie);
    const info = (await (
      await SELF.fetch(`${BASE}/api/rooms/${code}`, { headers: { Cookie: hostCookie } })
    ).json()) as { phase: string; route: { hash: string } };
    expect(info.phase).toBe('lobby');
    expect(info.route.hash).toBe('demo-emmental');

    const a = await connect(code, hostCookie);
    await a.next('welcome');
    a.send({ type: 'hello', riderId: 'ignored', name: 'Anna', color: '#e63946' });
    const bCookie = await devLogin('Beat');
    const b = await connect(code, bCookie);
    b.send({ type: 'hello', riderId: 'ignored', name: 'Beat', color: '#3a86ff' });
    const lobby = await a.next('lobby', (m) => m.riders.length === 2);
    expect(lobby.riders.find((r) => r.name === 'Anna')!.host).toBe(true);
    expect(lobby.riders.every((r) => r.connected)).toBe(true);

    b.send({ type: 'ready', ready: true });
    await a.next('lobby', (m) => m.riders.some((r) => r.name === 'Beat' && r.ready));

    b.send({ type: 'start' });
    expect((await b.next('error')).code).toBe('not_host');

    const t0 = Date.now();
    a.send({ type: 'start' });
    const cd = await b.next('lobby', (m) => m.phase === 'countdown');
    expect(cd.startAt! - t0).toBeGreaterThan(9000);
    expect(cd.startAt! - t0).toBeLessThan(11000);

    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
    await runDurableObjectAlarm(stub);
    await a.next('lobby', (m) => m.phase === 'riding');

    a.send({ type: 'state', seq: 1, tClient: Date.now(), d: 10, v: 9, p: 220, cad: 90, hr: 140, lap: 1 });
    b.send({ type: 'state', seq: 1, tClient: Date.now(), d: 5, v: 8.5, p: 200, cad: 88, hr: 150, lap: 1 });
    const st = await b.next('state', (m) => m.riders.length === 2 && m.riders.every((r) => r.d > 0));
    expect(st.riders.find((r) => r.name === 'Anna')).toMatchObject({ d: 10, v: 9, p: 220, connected: true });
    // broadcast cadence ~10 Hz
    const before = b.msgs.filter((m) => m.type === 'state').length;
    await new Promise((r) => setTimeout(r, 550));
    const after = b.msgs.filter((m) => m.type === 'state').length;
    expect(after - before).toBeGreaterThanOrEqual(4);

    // stale sequence numbers are ignored
    a.send({ type: 'state', seq: 1, tClient: Date.now(), d: 999, v: 0, p: 0, cad: 0, hr: 0, lap: 1 });
    a.send({ type: 'ping', tClient: 123 });
    const pong = await a.next('pong');
    expect(pong.tClient).toBe(123);
    const latest = await b.next('state', (m) => m.tServer > pong.tServer);
    expect(latest.riders.find((r) => r.name === 'Anna')!.d).toBe(10);

    // disconnect → shown as disconnected; rejoin resumes the position
    b.ws.close(1000, 'bye');
    await a.next('lobby', (m) => m.riders.some((r) => r.name === 'Beat' && !r.connected));
    const b2 = await connect(code, bCookie);
    b2.send({ type: 'hello', riderId: 'x', name: 'Beat', color: '#3a86ff' });
    const s2 = await b2.next('state', (m) => m.riders.some((r) => r.name === 'Beat' && r.connected));
    expect(s2.riders.find((r) => r.name === 'Beat')!.d).toBe(5);
    a.ws.close();
    b2.ws.close();
  });

  it('relays a cowbell ("Hopp hopp!") to the others, with a per-rider cooldown', async () => {
    const aCookie = await devLogin('Corsin');
    const code = await createRoom(aCookie);
    const a = await connect(code, aCookie);
    a.send({ type: 'hello', riderId: '', name: 'Corsin', color: '#e63946' });
    const b = await connect(code, await devLogin('Dora'));
    b.send({ type: 'hello', riderId: '', name: 'Dora', color: '#3a86ff' });
    await a.next('lobby', (m) => m.riders.length === 2);

    a.send({ type: 'cheer' });
    const cheer = await b.next('cheer');
    expect(cheer).toMatchObject({ name: 'Corsin', color: '#e63946' });

    // a second ring inside the cooldown is dropped; the sender never gets its own cheer back
    a.send({ type: 'cheer' });
    a.send({ type: 'ping', tClient: 1 });
    await a.next('pong');
    await new Promise((r) => setTimeout(r, 100));
    expect(b.msgs.some((m) => m.type === 'cheer')).toBe(false);
    expect(a.msgs.some((m) => m.type === 'cheer')).toBe(false);
    a.ws.close();
    b.ws.close();
  });

  it('rejects the 11th rider', async () => {
    const host = await devLogin('Host');
    const code = await createRoom(host);
    const clients: Client[] = [];
    for (let i = 0; i < 10; i++) {
      const c = await connect(code, i === 0 ? host : await devLogin(`R${i}`));
      c.send({ type: 'hello', riderId: '', name: `R${i}`, color: '#fff' });
      clients.push(c);
    }
    await clients[0]!.next('lobby', (m) => m.riders.length === 10);
    const extra = await connect(code, await devLogin('Zu Viel'));
    extra.send({ type: 'hello', riderId: '', name: 'Zu Viel', color: '#fff' });
    expect((await extra.next('error')).code).toBe('room_full');
    for (const c of clients) c.ws.close();
  });

  it('requires a session and a valid code', async () => {
    expect((await SELF.fetch(`${BASE}/api/rooms/ABCDEF`)).status).toBe(401);
    const cookie = await devLogin('Carla');
    expect((await SELF.fetch(`${BASE}/api/rooms/abc`, { headers: { Cookie: cookie } })).status).toBe(404);
    expect((await SELF.fetch(`${BASE}/api/rooms/ZZZZZZ`, { headers: { Cookie: cookie } })).status).toBe(404);
  });
});
