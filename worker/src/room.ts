/**
 * Multiplayer room — one Durable Object per room, WebSocket Hibernation API (SPEC §12).
 * Clients send state at 5 Hz; the room broadcasts all riders at 10 Hz while riding.
 */
import { DurableObject } from 'cloudflare:workers';
import {
  CHEER_COOLDOWN_MS,
  COUNTDOWN_MS,
  isClientMessage,
  MAX_RIDERS,
  SERVER_BROADCAST_HZ,
  type ClientMessage,
  type LobbyRider,
  type RiderSnapshot,
  type RoomPhase,
  type RouteRef,
  type ServerMessage,
} from '@velostube/shared';
import type { Env } from './env';

interface RoomMeta {
  code: string;
  hostId: string;
  route: RouteRef | null;
  phase: RoomPhase;
  startAt: number | null;
  createdAt: number;
}

interface RiderState {
  id: string;
  name: string;
  color: string;
  ready: boolean;
  d: number;
  v: number;
  p: number;
  cad: number;
  hr: number;
  lap: number;
  tSample: number;
  seq: number;
}

interface Attachment {
  riderId: string;
  name: string;
  /** Last state, kept on the socket so it survives hibernation. */
  state?: RiderState;
}

const BROADCAST_MS = 1000 / SERVER_BROADCAST_HZ;

export class Room extends DurableObject<Env> {
  private meta: RoomMeta | null = null;
  private readonly riders = new Map<string, RiderState>();
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Last cowbell per rider (in memory only; losing it on hibernation just resets the cooldown). */
  private readonly lastCheer = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.meta = (await ctx.storage.get<RoomMeta>('meta')) ?? null;
      const stored = (await ctx.storage.get<Record<string, RiderState>>('riders')) ?? {};
      for (const r of Object.values(stored)) this.riders.set(r.id, r);
      // Positions newer than storage live on the sockets (hibernation-safe).
      for (const ws of ctx.getWebSockets()) {
        const a = ws.deserializeAttachment() as Attachment | null;
        if (a?.state) this.riders.set(a.riderId, a.state);
      }
      if (this.meta?.phase === 'riding' && this.connectedIds().size > 0) this.startBroadcast();
    });
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/init') && request.method === 'POST') {
      const body = (await request.json()) as { code: string; hostId: string; route: RouteRef | null };
      if (!this.meta) {
        this.meta = {
          code: body.code,
          hostId: body.hostId,
          route: body.route,
          phase: 'lobby',
          startAt: null,
          createdAt: Date.now(),
        };
        await this.ctx.storage.put('meta', this.meta);
      }
      return Response.json(this.lobby());
    }
    if (!this.meta) return Response.json({ error: 'not_found' }, { status: 404 });
    if (url.pathname.endsWith('/info')) return Response.json(this.lobby());
    if (request.headers.get('Upgrade') === 'websocket') {
      const riderId = request.headers.get('X-VeloStube-User');
      const name = decodeURIComponent(request.headers.get('X-VeloStube-Name') ?? 'Fahrer');
      if (!riderId) return new Response('unauthorized', { status: 401 });
      const pair = new WebSocketPair();
      const [client, server] = [pair[0], pair[1]];
      this.ctx.acceptWebSocket(server, [riderId]);
      server.serializeAttachment({ riderId, name } satisfies Attachment);
      this.send(server, { type: 'welcome', riderId, tServer: Date.now() });
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response('bad request', { status: 400 });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    let msg: unknown;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return this.send(ws, { type: 'error', code: 'bad_message', message: 'invalid JSON' });
    }
    if (!isClientMessage(msg))
      return this.send(ws, { type: 'error', code: 'bad_message', message: 'unknown type' });
    const att = ws.deserializeAttachment() as Attachment;
    await this.handle(ws, att, msg);
  }

  private async handle(ws: WebSocket, att: Attachment, msg: ClientMessage): Promise<void> {
    const meta = this.meta!;
    const now = Date.now();
    switch (msg.type) {
      case 'hello': {
        const known = this.riders.get(att.riderId);
        if (!known && this.riders.size >= MAX_RIDERS) {
          this.send(ws, { type: 'error', code: 'room_full', message: `max ${MAX_RIDERS} riders` });
          ws.close(4001, 'room_full');
          return;
        }
        // Close older sockets of the same rider (rejoin from a reloaded tab).
        for (const other of this.ctx.getWebSockets(att.riderId))
          if (other !== ws) other.close(4000, 'replaced');
        const r: RiderState = known ?? {
          id: att.riderId,
          name: att.name,
          color: msg.color,
          ready: false,
          d: 0,
          v: 0,
          p: 0,
          cad: 0,
          hr: 0,
          lap: 1,
          tSample: now,
          seq: 0,
        };
        r.name = att.name || msg.name;
        r.color = msg.color;
        this.riders.set(r.id, r);
        ws.serializeAttachment({ ...att, state: r } satisfies Attachment);
        await this.persistRiders();
        this.broadcast(this.lobby());
        if (meta.phase === 'riding') this.startBroadcast();
        return;
      }
      case 'ready': {
        const r = this.riders.get(att.riderId);
        if (!r) return;
        r.ready = msg.ready;
        await this.persistRiders();
        this.broadcast(this.lobby());
        return;
      }
      case 'start': {
        if (att.riderId !== meta.hostId)
          return this.send(ws, { type: 'error', code: 'not_host', message: 'only the host can start' });
        if (meta.phase !== 'lobby') return;
        meta.phase = 'countdown';
        meta.startAt = now + COUNTDOWN_MS;
        for (const r of this.riders.values()) Object.assign(r, { d: 0, v: 0, lap: 1, tSample: now });
        await this.ctx.storage.put('meta', meta);
        await this.ctx.storage.setAlarm(meta.startAt);
        this.broadcast(this.lobby());
        return;
      }
      case 'state': {
        const r = this.riders.get(att.riderId);
        if (!r || msg.seq <= r.seq) return;
        Object.assign(r, {
          d: msg.d,
          v: msg.v,
          p: msg.p,
          cad: msg.cad,
          hr: msg.hr,
          lap: msg.lap,
          seq: msg.seq,
          tSample: now,
        });
        ws.serializeAttachment({ ...att, state: r } satisfies Attachment);
        if (meta.phase === 'riding') this.startBroadcast();
        return;
      }
      case 'ping':
        return this.send(ws, { type: 'pong', tClient: msg.tClient, tServer: Date.now() });
      case 'cheer': {
        const r = this.riders.get(att.riderId);
        if (!r || now - (this.lastCheer.get(r.id) ?? 0) < CHEER_COOLDOWN_MS) return;
        this.lastCheer.set(r.id, now);
        this.broadcast({ type: 'cheer', from: r.id, name: r.name, color: r.color, tServer: now }, ws);
        return;
      }
    }
  }

  override async alarm(): Promise<void> {
    const meta = this.meta;
    if (meta?.phase === 'countdown') {
      meta.phase = 'riding';
      await this.ctx.storage.put('meta', meta);
      this.broadcast(this.lobby());
      this.startBroadcast();
    }
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.onGone(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.onGone(ws);
  }

  private async onGone(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as Attachment | null;
    // Keep the rider (rejoin resumes the position); after hibernation the socket carries the latest state.
    if (att?.state && !this.riders.has(att.riderId)) this.riders.set(att.riderId, att.state);
    await this.persistRiders();
    this.broadcast(this.lobby(), ws);
    if (this.connectedIds(ws).size === 0) this.stopBroadcast();
  }

  private connectedIds(exclude?: WebSocket): Set<string> {
    const ids = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude || ws.readyState !== WebSocket.OPEN) continue;
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a) ids.add(a.riderId);
    }
    return ids;
  }

  private lobby(): ServerMessage {
    const meta = this.meta!;
    const connected = this.connectedIds();
    const riders: LobbyRider[] = [...this.riders.values()].map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      ready: r.ready,
      host: r.id === meta.hostId,
      connected: connected.has(r.id),
    }));
    return {
      type: 'lobby',
      code: meta.code,
      phase: meta.phase,
      hostId: meta.hostId,
      route: meta.route,
      riders,
      startAt: meta.startAt,
    };
  }

  private snapshot(): ServerMessage {
    const connected = this.connectedIds();
    const riders: RiderSnapshot[] = [...this.riders.values()].map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      d: r.d,
      v: r.v,
      p: r.p,
      cad: r.cad,
      hr: r.hr,
      lap: r.lap,
      tSample: r.tSample,
      connected: connected.has(r.id),
    }));
    return { type: 'state', tServer: Date.now(), riders };
  }

  private startBroadcast(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.connectedIds().size === 0) return this.stopBroadcast();
      this.broadcast(this.snapshot());
    }, BROADCAST_MS);
  }

  private stopBroadcast(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async persistRiders(): Promise<void> {
    await this.ctx.storage.put('riders', Object.fromEntries(this.riders));
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* socket closing */
    }
  }

  private broadcast(msg: ServerMessage, exclude?: WebSocket): void {
    const s = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      try {
        ws.send(s);
      } catch {
        /* ignore */
      }
    }
  }
}
