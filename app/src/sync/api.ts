/** API client for the Worker (same origin: Vite proxy in dev, Pages Function proxy in production). */
import { API_BASE } from '@/env';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function bytes(path: string): Promise<Uint8Array> {
  const res = await fetch(`${API_BASE}${path}`, { credentials: 'include' });
  if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { credentials: 'include', ...init });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const b = (await res.json()) as { error?: string };
      if (b.error) msg = b.error;
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, msg);
  }
  return (await res.json()) as T;
}

export interface Me {
  id: string;
  name: string;
  avatarUrl: string | null;
  athleteId: number;
  stravaConnected: boolean;
  /** May approve public routes. */
  admin?: boolean;
}

export interface PublicRouteInfo {
  id: string;
  name: string;
  distanceM: number;
  ascentM: number;
  approvedAt: number;
  /** Id of the proposer's own route this public route came from. */
  sourceRouteId?: string;
}

export type SubmissionStatus = 'pending' | 'approved' | 'rejected';

export interface OwnSubmission {
  id: string;
  routeId: string;
  name: string;
  status: SubmissionStatus;
  reason: string | null;
  createdAt: number;
  decidedAt: number | null;
}

export interface AdminSubmission extends OwnSubmission {
  userId: string;
  userName: string;
  note: string | null;
  distanceM: number;
  ascentM: number;
  startLat: number;
  startLon: number;
  routeBytes: number;
  terrainBytes: number;
}

export interface SubmissionMeta {
  routeId: string;
  name: string;
  note?: string;
  distanceM: number;
  ascentM: number;
  startLat: number;
  startLon: number;
}

export interface StravaUploadStatus {
  id: number;
  status: string;
  error: string | null;
  activity_id: number | null;
  /** Pictures Strava takes for this activity; 0 unless Strava has enabled photos for the app. */
  photo_slots?: number;
}

export interface RoomLobby {
  type: 'lobby';
  code: string;
  phase: 'lobby' | 'countdown' | 'riding' | 'finished';
  hostId: string | null;
  route: { hash: string; name: string; distanceM: number; loop: boolean } | null;
  riders: { id: string; name: string; color: string; ready: boolean; host: boolean; connected: boolean }[];
  startAt: number | null;
}

export const api = {
  loginUrl: () => `${API_BASE}/api/auth/strava/login`,
  me: () => call<Me>('/api/me'),
  logout: () => call<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  disconnect: () => call<{ ok: boolean }>('/api/auth/strava/disconnect', { method: 'POST' }),
  sync: <T>(body: unknown) =>
    call<T>('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  putRoute: (id: string, json: string) =>
    call<{ ok: boolean; key: string }>(`/api/routes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: json,
    }),
  getRoute: <T>(id: string) => call<T>(`/api/routes/${encodeURIComponent(id)}`),
  putRideFit: (id: string, fit: Uint8Array) =>
    call<{ ok: boolean; key: string }>(`/api/rides/${encodeURIComponent(id)}/fit`, {
      method: 'PUT',
      body: new Uint8Array(fit),
    }),
  getRideFit: async (id: string): Promise<Uint8Array> => {
    const res = await fetch(`${API_BASE}/api/rides/${encodeURIComponent(id)}/fit`, {
      credentials: 'include',
    });
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  },
  stravaUpload: (rideId: string, fit: Uint8Array, name: string, description: string) =>
    call<StravaUploadStatus>(
      `/api/strava/upload?rideId=${encodeURIComponent(rideId)}&name=${encodeURIComponent(name)}&description=${encodeURIComponent(description)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(fit) },
    ),
  stravaPhotos: (uploadId: number, jpegs: Uint8Array[]) => {
    const fd = new FormData();
    jpegs.forEach((j, i) =>
      fd.append('photo', new Blob([new Uint8Array(j)], { type: 'image/jpeg' }), `${i + 1}.jpg`),
    );
    return call<{ uploaded: number }>(`/api/strava/upload/${uploadId}/photos`, { method: 'POST', body: fd });
  },
  devLogin: (name: string) =>
    call<{ id: string; name: string }>('/api/auth/dev-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  createRoom: (route: { hash: string; name: string; distanceM: number; loop: boolean }) =>
    call<{ code: string; lobby: RoomLobby }>('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ route }),
    }),
  roomInfo: (code: string) => call<RoomLobby>(`/api/rooms/${encodeURIComponent(code)}`),
  // ---- public routes (SPEC §8.5) ----
  publicRoutes: (signal?: AbortSignal) =>
    call<{ routes: PublicRouteInfo[] }>('/api/public-routes', signal ? { signal } : {}),
  publicRoute: <T>(id: string) => call<T>(`/api/public-routes/${encodeURIComponent(id)}/route`),
  publicTerrain: (id: string) => bytes(`/api/public-routes/${encodeURIComponent(id)}/terrain`),
  submitRoute: (meta: SubmissionMeta, routeJson: string, terrain: Uint8Array) => {
    const fd = new FormData();
    fd.set('meta', JSON.stringify(meta));
    fd.set('route', new Blob([routeJson], { type: 'application/json' }), 'route.json');
    fd.set('terrain', new Blob([terrain as BlobPart], { type: 'application/octet-stream' }), 'terrain.bin');
    return call<{ ok: boolean; id: string; status: SubmissionStatus; notified: boolean }>(
      '/api/route-submissions',
      {
        method: 'POST',
        body: fd,
      },
    );
  },
  mySubmissions: () =>
    call<{ submissions: OwnSubmission[]; limitPerDay: number }>('/api/route-submissions/mine'),
  adminSubmissions: (status?: SubmissionStatus) =>
    call<{ submissions: AdminSubmission[] }>(
      `/api/admin/route-submissions${status ? `?status=${status}` : ''}`,
    ),
  adminSubmissionRoute: <T>(id: string) =>
    call<T>(`/api/admin/route-submissions/${encodeURIComponent(id)}/route`),
  adminSubmissionTerrain: (id: string) =>
    bytes(`/api/admin/route-submissions/${encodeURIComponent(id)}/terrain`),
  decideSubmission: (
    id: string,
    body: { action: 'approve' | 'reject' | 'withdraw'; name?: string; reason?: string },
  ) =>
    call<AdminSubmission>(`/api/admin/route-submissions/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  stravaUploadStatus: (uploadId: number, rideId: string) =>
    call<StravaUploadStatus>(`/api/strava/upload/${uploadId}?rideId=${encodeURIComponent(rideId)}`),
};
