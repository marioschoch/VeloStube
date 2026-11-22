/**
 * Multiplayer client (SPEC §12): WebSocket to the room DO, state at 5 Hz, ping every 2 s,
 * interpolated remote riders, drafting computed locally from the interpolated positions.
 */
import {
  CHEER_COOLDOWN_MS,
  CLIENT_STATE_HZ,
  DISCONNECT_FADE_MS,
  PING_INTERVAL_MS,
  type ClientMessage,
  type LobbyRider,
  type RiderSnapshot,
  type RoomPhase,
  type RouteRef,
  type ServerMessage,
} from '@velostube/shared';
import { create } from 'zustand';
import { draftReduction } from '@/physics/draft';
import { DRAFT } from '@/physics/bike';
import { getSession } from '@/ride/manager';
import { getSettings } from '@/store/settings';
import { useCelebrations } from '@/store/celebrations';
import type { Course } from '@/routes/course';
import type { RiderRender } from '@/world/World';
import { absoluteDistance, ClockSync, estimateDistance, laneFor, RemoteTrack } from './interpolation';

export interface RoomState {
  code: string | null;
  status: 'idle' | 'connecting' | 'open' | 'closed' | 'error';
  error: string | null;
  myId: string | null;
  phase: RoomPhase;
  hostId: string | null;
  route: RouteRef | null;
  lobby: LobbyRider[];
  startAt: number | null;
  rttMs: number | null;
}

export const useRoom = create<RoomState>(() => ({
  code: null,
  status: 'idle',
  error: null,
  myId: null,
  phase: 'lobby',
  hostId: null,
  route: null,
  lobby: [],
  startAt: null,
  rttMs: null,
}));

export interface RemoteView {
  id: string;
  name: string;
  color: string;
  /** Rendered course distance (wrapped). */
  d: number;
  absD: number;
  lap: number;
  v: number;
  cad: number;
  p: number;
  connected: boolean;
  opacity: number;
  /** + ahead / − behind (seconds at my speed). */
  gapSec: number;
}

const PALETTE = [
  '#3a86ff',
  '#2ec27e',
  '#f6c343',
  '#9d4edd',
  '#f77f00',
  '#00b4d8',
  '#ff70a6',
  '#8ac926',
  '#ffffff',
];

/** Keep riders distinguishable: if a remote rider uses my colour, pick a stable palette colour instead. */
export function distinctColor(id: string, color: string, myColor: string): string {
  if (color.toLowerCase() !== myColor.toLowerCase()) return color;
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  readonly clock = new ClockSync();
  private snapshots = new Map<string, RiderSnapshot>();
  private tracks = new Map<string, RemoteTrack>();
  private stateTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private seq = 0;
  private lastFrame = performance.now();
  private views: RemoteView[] = [];
  private course: Course | null = null;
  private closedByUser = false;

  connect(code: string): void {
    this.close();
    this.closedByUser = false;
    useRoom.setState({ code, status: 'connecting', error: null });
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/api/rooms/${code}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      useRoom.setState({ status: 'open' });
      const s = getSettings();
      this.send({ type: 'hello', riderId: '', name: s.displayName, color: s.riderColor });
      this.ping();
      this.pingTimer = setInterval(() => this.ping(), PING_INTERVAL_MS);
    };
    ws.onmessage = (e) => this.onMessage(JSON.parse(String(e.data)) as ServerMessage);
    ws.onclose = () => {
      this.stopTimers();
      if (!this.closedByUser && useRoom.getState().status !== 'error') {
        useRoom.setState({ status: 'closed' });
        // try to rejoin (resumes our position on the server)
        setTimeout(() => {
          if (!this.closedByUser && useRoom.getState().code === code) this.connect(code);
        }, 2000);
      }
    };
    ws.onerror = () => useRoom.setState({ error: 'Verbindung fehlgeschlagen' });
  }

  close(): void {
    this.closedByUser = true;
    this.stopTimers();
    this.ws?.close();
    this.ws = null;
  }

  leave(): void {
    this.close();
    this.snapshots.clear();
    this.tracks.clear();
    this.views = [];
    useRoom.setState({
      code: null,
      status: 'idle',
      lobby: [],
      phase: 'lobby',
      startAt: null,
      route: null,
      hostId: null,
    });
  }

  setReady(ready: boolean): void {
    this.send({ type: 'ready', ready });
  }

  start(): void {
    this.send({ type: 'start' });
  }

  private lastCheer = 0;

  /** Ring the cowbell for the group ("Hopp hopp!"). Same cooldown as the server, so the toast never lies. */
  cheer(): boolean {
    const now = Date.now();
    if (this.ws?.readyState !== WebSocket.OPEN || now - this.lastCheer < CHEER_COOLDOWN_MS) return false;
    this.lastCheer = now;
    this.send({ type: 'cheer' });
    const s = getSettings();
    useCelebrations.getState().push({ kind: 'cheer', name: s.displayName, color: s.riderColor, self: true });
    return true;
  }

  /** Start streaming our state (call when the ride starts). */
  startStreaming(course: Course): void {
    this.course = course;
    if (this.stateTimer) clearInterval(this.stateTimer);
    this.stateTimer = setInterval(() => this.sendState(), 1000 / CLIENT_STATE_HZ);
  }

  private stopTimers(): void {
    if (this.stateTimer) clearInterval(this.stateTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.stateTimer = null;
    this.pingTimer = null;
  }

  private send(m: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private ping(): void {
    this.send({ type: 'ping', tClient: Date.now() });
  }

  private sendState(): void {
    const s = getSession();
    if (!s) return;
    this.send({
      type: 'state',
      seq: ++this.seq,
      tClient: Date.now(),
      d: s.courseD,
      v: s.v,
      p: Math.round(s.live.powerW),
      cad: Math.round(s.live.cadenceRpm),
      hr: Math.round(s.live.hrBpm),
      lap: s.routeLap,
    });
  }

  private onMessage(m: ServerMessage): void {
    switch (m.type) {
      case 'welcome':
        useRoom.setState({ myId: m.riderId });
        break;
      case 'lobby':
        useRoom.setState({
          phase: m.phase,
          hostId: m.hostId,
          route: m.route,
          lobby: m.riders,
          startAt: m.startAt,
          code: m.code,
        });
        break;
      case 'state':
        for (const r of m.riders) this.snapshots.set(r.id, r);
        break;
      case 'pong':
        this.clock.add(m.tClient, m.tServer, Date.now());
        useRoom.setState({ rttMs: Math.round(this.clock.rtt) });
        break;
      case 'cheer':
        if (m.from !== useRoom.getState().myId)
          useCelebrations.getState().push({
            kind: 'cheer',
            name: m.name,
            color: distinctColor(m.from, m.color, getSettings().riderColor),
            self: false,
          });
        break;
      case 'error':
        useRoom.setState({
          error: m.code === 'room_full' ? 'room_full' : m.message,
          status: m.code === 'room_full' ? 'error' : useRoom.getState().status,
        });
        break;
    }
  }

  /** Update interpolated remote riders (call once per frame or at ≥ 10 Hz). */
  tick(): RemoteView[] {
    const now = performance.now();
    const dt = Math.min(0.2, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const session = getSession();
    const course = this.course ?? session?.course ?? null;
    if (!course) return (this.views = []);
    const L = course.loop && Number.isFinite(course.length) ? course.length : null;
    const myId = useRoom.getState().myId;
    const serverNow = this.clock.serverNow();
    const mySelfAbs = session ? absoluteDistance(session.routeLap, session.courseD, L) : 0;
    const myV = Math.max(3, session?.v ?? 0);
    const views: RemoteView[] = [];
    for (const r of this.snapshots.values()) {
      if (r.id === myId) continue;
      const target = absoluteDistance(
        r.lap,
        estimateDistance(r.d, r.connected ? r.v : 0, r.tSample, serverNow),
        L,
      );
      let tr = this.tracks.get(r.id);
      if (!tr) this.tracks.set(r.id, (tr = new RemoteTrack()));
      const abs = tr.update(target, dt, r.connected ? r.v : 0);
      const lap = L ? Math.floor(abs / L) + 1 : 1;
      const d = L ? abs - (lap - 1) * L : Math.min(abs, course.length);
      const sinceSeen = serverNow - r.tSample;
      const opacity = r.connected
        ? 1
        : sinceSeen < DISCONNECT_FADE_MS
          ? 1
          : Math.max(0, 1 - (sinceSeen - DISCONNECT_FADE_MS) / 2000);
      views.push({
        id: r.id,
        name: r.name,
        color: distinctColor(r.id, r.color, getSettings().riderColor),
        d,
        absD: abs,
        lap,
        v: r.connected ? r.v : 0,
        cad: r.connected ? r.cad : 0,
        p: r.p,
        connected: r.connected,
        opacity,
        gapSec: (abs - mySelfAbs) / myV,
      });
    }
    this.views = views;
    return views;
  }

  get remote(): RemoteView[] {
    return this.views;
  }

  /** Draft reduction for me from riders ahead on the same lap (SPEC §9.4/§12.4). */
  draft(): number {
    const s = getSession();
    if (!s) return 0;
    const gaps = this.views
      .filter((v) => v.opacity > 0.5 && v.lap === s.routeLap)
      .map((v) => v.d - s.courseD);
    return draftReduction(gaps, DRAFT);
  }

  /** Renderable avatars for the world (with lane offsets). */
  renders(): RiderRender[] {
    const ids = [...this.views.map((v) => v.id), useRoom.getState().myId ?? 'self'];
    return this.views
      .filter((v) => v.opacity > 0.01)
      .map((v) => ({
        id: v.id,
        name: v.name,
        color: v.color,
        d: v.d,
        lane: laneFor(v.id, ids),
        cadence: v.cad,
        speed: v.v,
        direction: 1 as const,
        opacity: v.opacity,
      }));
  }

  /** My lane (so I don't overlap others). */
  myLane(): number {
    const ids = [...this.views.map((v) => v.id), useRoom.getState().myId ?? 'self'];
    return laneFor(useRoom.getState().myId ?? 'self', ids);
  }
}

export const mp = new MultiplayerClient();
