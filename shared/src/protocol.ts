/**
 * Multiplayer wire protocol (SPEC §12.2). JSON messages, kept small.
 * Shared between the app (client) and the worker (Durable Object room).
 */

export const MAX_RIDERS = 10;
export const CLIENT_STATE_HZ = 5;
export const SERVER_BROADCAST_HZ = 10;
export const PING_INTERVAL_MS = 2000;
export const COUNTDOWN_MS = 10_000;
export const DISCONNECT_FADE_MS = 15_000;
/** Minimum time between two cowbells ("Hopp hopp!") from the same rider. */
export const CHEER_COOLDOWN_MS = 3000;

export type RoomPhase = 'lobby' | 'countdown' | 'riding' | 'finished';

export interface RouteRef {
  /** Hash of the processed route; joiners download it from R2 via /api/routes/:hash. */
  hash: string;
  name: string;
  distanceM: number;
  loop: boolean;
}

/** Client → server, 5 Hz while riding. */
export interface ClientState {
  type: 'state';
  seq: number;
  tClient: number;
  d: number;
  v: number;
  p: number;
  cad: number;
  hr: number;
  lap: number;
}

export interface ClientHello {
  type: 'hello';
  riderId: string;
  name: string;
  color: string;
}

export interface ClientReady {
  type: 'ready';
  ready: boolean;
}

export interface ClientStart {
  type: 'start';
}

export interface ClientPing {
  type: 'ping';
  tClient: number;
}

/** Ring the cowbell for the group ("Hopp hopp!"); rate-limited to one per CHEER_COOLDOWN_MS per rider. */
export interface ClientCheer {
  type: 'cheer';
}

export type ClientMessage = ClientHello | ClientReady | ClientStart | ClientState | ClientPing | ClientCheer;

export interface RiderSnapshot {
  id: string;
  name: string;
  color: string;
  d: number;
  v: number;
  p: number;
  cad: number;
  hr: number;
  lap: number;
  /** Server time when this sample was received (ms). */
  tSample: number;
  connected: boolean;
}

/** Server → clients, 10 Hz. */
export interface ServerState {
  type: 'state';
  tServer: number;
  riders: RiderSnapshot[];
}

export interface LobbyRider {
  id: string;
  name: string;
  color: string;
  ready: boolean;
  host: boolean;
  connected: boolean;
}

export interface ServerLobby {
  type: 'lobby';
  code: string;
  phase: RoomPhase;
  hostId: string | null;
  route: RouteRef | null;
  riders: LobbyRider[];
  /** Server time at which riding starts (set during countdown). */
  startAt: number | null;
}

export interface ServerPong {
  type: 'pong';
  tClient: number;
  tServer: number;
}

export interface ServerError {
  type: 'error';
  code: 'room_full' | 'not_host' | 'bad_message' | 'no_route' | 'not_found';
  message: string;
}

export interface ServerWelcome {
  type: 'welcome';
  riderId: string;
  tServer: number;
}

/** A rider rang the cowbell; sent to everyone else in the room. */
export interface ServerCheer {
  type: 'cheer';
  from: string;
  name: string;
  color: string;
  tServer: number;
}

export type ServerMessage =
  ServerState | ServerLobby | ServerPong | ServerError | ServerWelcome | ServerCheer;

export function isClientMessage(x: unknown): x is ClientMessage {
  if (!x || typeof x !== 'object') return false;
  const t = (x as { type?: unknown }).type;
  return t === 'hello' || t === 'ready' || t === 'start' || t === 'state' || t === 'ping' || t === 'cheer';
}

/** Room codes: 6 chars, no ambiguous characters. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function isValidRoomCode(code: string): boolean {
  return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(code);
}
