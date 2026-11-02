-- VeloStube D1 schema (SPEC §13). Last-write-wins sync by updated_at (ms).

CREATE TABLE users (
  id TEXT PRIMARY KEY,               -- 'strava:<athlete id>'
  strava_athlete_id INTEGER UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  settings_json TEXT,                -- synced app settings
  settings_updated_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Strava OAuth tokens, encrypted with the TOKEN_ENC_KEY Worker secret (AES-GCM).
CREATE TABLE strava_tokens (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_token_enc TEXT NOT NULL,
  refresh_token_enc TEXT NOT NULL,
  expires_at INTEGER NOT NULL,       -- unix seconds
  scope TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE workouts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  json TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE plans (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  date TEXT NOT NULL,
  json TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

-- Route metadata; the processed route lives in R2 under r2_key.
CREATE TABLE routes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  meta_json TEXT NOT NULL,
  r2_key TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

-- Ride summary; FIT file in R2 under r2_key.
CREATE TABLE rides (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  json TEXT NOT NULL,                -- RideRecord (summary, laps, …) without samples
  r2_key TEXT,
  strava_activity_id INTEGER,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX rides_user_started ON rides(user_id, started_at);
CREATE INDEX workouts_user_updated ON workouts(user_id, updated_at);
CREATE INDEX plans_user_updated ON plans(user_id, updated_at);
CREATE INDEX routes_user_updated ON routes(user_id, updated_at);

-- Optional room registry (rooms themselves are Durable Objects).
CREATE TABLE rooms (
  code TEXT PRIMARY KEY,
  host_user_id TEXT NOT NULL,
  route_id TEXT,
  created_at INTEGER NOT NULL
);
