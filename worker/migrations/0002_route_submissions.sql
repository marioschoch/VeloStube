-- Routes riders propose for everyone (SPEC §8.5). Files live in R2 under submissions/<id>/{route.json,terrain.bin}.
-- The rider's browser builds route and terrain; the admin approves or rejects; approved ones are public.

CREATE TABLE route_submissions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  route_id TEXT NOT NULL,            -- the rider's own route id (content hash)
  name TEXT NOT NULL,
  note TEXT,
  distance_m REAL NOT NULL,
  ascent_m REAL NOT NULL,
  start_lat REAL NOT NULL,
  start_lon REAL NOT NULL,
  route_bytes INTEGER NOT NULL,
  terrain_bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
  reason TEXT,                       -- shown to the rider when rejected
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);

CREATE INDEX route_submissions_user ON route_submissions (user_id, created_at);
CREATE INDEX route_submissions_status ON route_submissions (status, decided_at);
