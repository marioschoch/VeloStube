/**
 * Strava API client (SPEC §11): OAuth token exchange/refresh, uploads, upload polling, deauthorization.
 * Endpoints verified against developers.strava.com (PROTOCOLS.md §8).
 */
import type { Env } from './env';
import { decryptToken, encryptToken } from './auth';

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export const STRAVA_OAUTH_AUTHORIZE = 'https://www.strava.com/oauth/authorize';
export const STRAVA_SCOPES = 'activity:write,read';

export function apiBase(env: Env): string {
  return env.STRAVA_API_BASE ?? 'https://www.strava.com';
}

export interface TokenResponse {
  token_type: string;
  access_token: string;
  refresh_token: string;
  expires_at: number;
  expires_in: number;
  athlete?: { id: number; firstname?: string; lastname?: string; profile?: string; profile_medium?: string };
}

export interface UploadStatus {
  id: number;
  id_str?: string;
  external_id?: string | null;
  error: string | null;
  status: string;
  activity_id: number | null;
  /**
   * Undocumented, only sent to apps Strava has enabled for photos (Zwift, Rouvy …): pre-signed addresses, one per
   * picture (PROTOCOLS.md §8).
   */
  photo_metadata?: (PhotoSlot | null)[] | null;
}

export interface PhotoSlot {
  uri: string;
  method: string;
  header?: Record<string, string>;
  max_size?: number;
}

export function authorizeUrl(env: Env, redirectUri: string, state: string): string {
  const u = new URL(STRAVA_OAUTH_AUTHORIZE);
  u.searchParams.set('client_id', env.STRAVA_CLIENT_ID ?? '');
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('approval_prompt', 'auto');
  u.searchParams.set('scope', STRAVA_SCOPES);
  u.searchParams.set('state', state);
  return u.toString();
}

async function tokenRequest(env: Env, f: Fetcher, body: Record<string, string>): Promise<TokenResponse> {
  const res = await f(`${apiBase(env)}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.STRAVA_CLIENT_ID ?? '',
      client_secret: env.STRAVA_CLIENT_SECRET ?? '',
      ...body,
    }).toString(),
  });
  if (!res.ok) throw new Error(`Strava token HTTP ${res.status}`);
  return (await res.json()) as TokenResponse;
}

export function exchangeCode(env: Env, f: Fetcher, code: string): Promise<TokenResponse> {
  return tokenRequest(env, f, { code, grant_type: 'authorization_code' });
}

export function refreshToken(env: Env, f: Fetcher, refresh: string): Promise<TokenResponse> {
  return tokenRequest(env, f, { refresh_token: refresh, grant_type: 'refresh_token' });
}

export async function storeTokens(env: Env, userId: string, t: TokenResponse, scope: string): Promise<void> {
  const key = env.TOKEN_ENC_KEY ?? '';
  await env.DB.prepare(
    `INSERT INTO strava_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scope, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(user_id) DO UPDATE SET access_token_enc = ?2, refresh_token_enc = ?3, expires_at = ?4, scope = ?5, updated_at = ?6`,
  )
    .bind(
      userId,
      await encryptToken(t.access_token, key),
      await encryptToken(t.refresh_token, key),
      t.expires_at,
      scope,
      Date.now(),
    )
    .run();
}

/** Valid access token for the user, refreshing it when it expires within 60 s. */
export async function getAccessToken(env: Env, f: Fetcher, userId: string): Promise<string | null> {
  const row = await env.DB.prepare(
    'SELECT access_token_enc, refresh_token_enc, expires_at, scope FROM strava_tokens WHERE user_id = ?1',
  )
    .bind(userId)
    .first<{ access_token_enc: string; refresh_token_enc: string; expires_at: number; scope: string }>();
  if (!row) return null;
  const key = env.TOKEN_ENC_KEY ?? '';
  if (row.expires_at - 60 > Math.floor(Date.now() / 1000)) return decryptToken(row.access_token_enc, key);
  const t = await refreshToken(env, f, await decryptToken(row.refresh_token_enc, key));
  await storeTokens(env, userId, t, row.scope);
  return t.access_token;
}

export async function deleteTokensForAthlete(env: Env, athleteId: number): Promise<void> {
  await env.DB.prepare(
    'DELETE FROM strava_tokens WHERE user_id = (SELECT id FROM users WHERE strava_athlete_id = ?1)',
  )
    .bind(athleteId)
    .run();
}

/** POST /api/v3/uploads (multipart). */
export async function uploadFit(
  env: Env,
  f: Fetcher,
  token: string,
  fit: Uint8Array,
  meta: { name: string; description?: string; externalId: string },
): Promise<UploadStatus> {
  const form = new FormData();
  form.append('file', new Blob([fit], { type: 'application/octet-stream' }), `${meta.externalId}.fit`);
  form.append('data_type', 'fit');
  form.append('name', meta.name);
  if (meta.description) form.append('description', meta.description);
  // No `trainer` flag: Strava drops the elevation gain of trainer activities. session.sub_sport
  // virtual_activity still makes it a VirtualRide (like Zwift's uploads).
  form.append('external_id', meta.externalId);
  const res = await f(`${apiBase(env)}/api/v3/uploads`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const body = (await res.json().catch(() => ({}))) as UploadStatus & { message?: string };
  if (!res.ok) throw new Error(body.message ?? body.error ?? `Strava upload HTTP ${res.status}`);
  return body;
}

export async function getUpload(
  env: Env,
  f: Fetcher,
  token: string,
  uploadId: number,
): Promise<UploadStatus> {
  const res = await f(`${apiBase(env)}/api/v3/uploads/${uploadId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Strava upload status HTTP ${res.status}`);
  return (await res.json()) as UploadStatus;
}

/** The addresses that take a JPEG; empty when Strava has not enabled photos for this app. */
export function photoSlots(st: UploadStatus): PhotoSlot[] {
  return (Array.isArray(st.photo_metadata) ? st.photo_metadata : []).filter(
    (p): p is PhotoSlot =>
      !!p &&
      p.method === 'PUT' &&
      p.header?.['Content-Type'] === 'image/jpeg' &&
      String(p.uri).startsWith('https://'),
  );
}

/** What the app gets to see: the number of photo slots instead of the pre-signed addresses. */
export function publicStatus(st: UploadStatus) {
  const { id, status, error, activity_id } = st;
  return { id, status, error, activity_id, photo_slots: photoSlots(st).length };
}

/** Put each picture into its slot; returns how many Strava took. */
export async function putPhotos(f: Fetcher, slots: PhotoSlot[], photos: Uint8Array[]): Promise<number> {
  const sent = await Promise.all(
    photos.slice(0, slots.length).map(async (jpeg, i) => {
      const slot = slots[i]!;
      if (slot.max_size && jpeg.length > slot.max_size) return false;
      try {
        // Pre-signed: no Authorization header, and exactly the headers Strava asks for.
        const res = await f(slot.uri, { method: 'PUT', headers: slot.header ?? {}, body: jpeg });
        if (!res.ok) console.warn(`Strava photo HTTP ${res.status}`);
        return res.ok;
      } catch {
        return false;
      }
    }),
  );
  return sent.filter(Boolean).length;
}

export async function deauthorize(env: Env, f: Fetcher, token: string): Promise<void> {
  await f(`${apiBase(env)}/oauth/deauthorize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ access_token: token }).toString(),
  });
}
