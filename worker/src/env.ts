export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ROOMS: DurableObjectNamespace;
  APP_ORIGIN: string;
  STRAVA_CLIENT_ID?: string;
  STRAVA_CLIENT_SECRET?: string;
  STRAVA_VERIFY_TOKEN?: string;
  SESSION_SECRET?: string;
  TOKEN_ENC_KEY?: string;
  /** Override for tests (mock Strava). */
  STRAVA_API_BASE?: string;
  /** "1" enables POST /api/auth/dev-login on localhost only (local multiplayer testing, E2E). Never set in production. */
  DEV_LOGIN?: string;
}
