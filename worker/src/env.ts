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
  /** Comma-separated user ids (e.g. "strava:123") that may approve public routes (secret). */
  ADMIN_USER_IDS?: string;
  /** Where route proposals are e-mailed (a verified Email Routing destination address; secret). */
  ADMIN_EMAIL?: string;
  /** Sender address on the Email Routing domain. */
  MAIL_FROM?: string;
  /** Email Routing send binding (only verified destination addresses on Workers Free). */
  EMAIL?: SendEmail;
  /** "1" enables POST /api/auth/dev-login on localhost only (local multiplayer testing, E2E). Never set in production. */
  DEV_LOGIN?: string;
}
