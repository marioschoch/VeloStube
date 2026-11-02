/**
 * Local-first sync (SPEC §13): the client sends everything changed since its last sync; the server applies
 * last-write-wins by `updatedAt` and returns everything that changed on the server since `since`.
 */
import type { Env } from './env';

interface Versioned {
  id: string;
  updatedAt: number;
  deleted?: boolean;
}

export interface SyncRequest {
  since: number;
  workouts?: (Versioned & Record<string, unknown>)[];
  plans?: (Versioned & { date: string } & Record<string, unknown>)[];
  routes?: (Versioned & { meta: { name: string } } & Record<string, unknown>)[];
  rides?: (Versioned & { startedAt: number; strava?: { state: string; activityId?: number } } & Record<
      string,
      unknown
    >)[];
  settings?: { value: Record<string, unknown>; updatedAt: number } | null;
}

export interface SyncResponse {
  serverTime: number;
  workouts: unknown[];
  plans: unknown[];
  routes: unknown[];
  rides: unknown[];
  settings: { value: Record<string, unknown>; updatedAt: number } | null;
  applied: { workouts: number; plans: number; routes: number; rides: number; settings: boolean };
}

const MAX_ITEMS = 2000;

export async function handleSync(env: Env, uid: string, req: SyncRequest): Promise<SyncResponse> {
  const since = Number(req.since) || 0;
  const now = Date.now();
  const applied = { workouts: 0, plans: 0, routes: 0, rides: 0, settings: false };
  const stmts: D1PreparedStatement[] = [];

  for (const w of (req.workouts ?? []).slice(0, MAX_ITEMS)) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO workouts (user_id, id, json, deleted, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(user_id, id) DO UPDATE SET json = ?3, deleted = ?4, updated_at = ?5 WHERE excluded.updated_at > workouts.updated_at`,
      ).bind(uid, w.id, JSON.stringify(w), w.deleted ? 1 : 0, w.updatedAt),
    );
    applied.workouts++;
  }
  for (const p of (req.plans ?? []).slice(0, MAX_ITEMS)) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO plans (user_id, id, date, json, deleted, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(user_id, id) DO UPDATE SET date = ?3, json = ?4, deleted = ?5, updated_at = ?6 WHERE excluded.updated_at > plans.updated_at`,
      ).bind(uid, p.id, p.date, JSON.stringify(p), p.deleted ? 1 : 0, p.updatedAt),
    );
    applied.plans++;
  }
  for (const r of (req.routes ?? []).slice(0, MAX_ITEMS)) {
    const { points: _p, ...meta } = r as Record<string, unknown>;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO routes (user_id, id, name, meta_json, r2_key, deleted, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(user_id, id) DO UPDATE SET name = ?3, meta_json = ?4, r2_key = ?5, deleted = ?6, updated_at = ?7 WHERE excluded.updated_at > routes.updated_at`,
      ).bind(
        uid,
        r.id,
        r.meta.name,
        JSON.stringify(meta),
        `routes/${r.id}.json`,
        r.deleted ? 1 : 0,
        r.updatedAt,
      ),
    );
    applied.routes++;
  }
  for (const r of (req.rides ?? []).slice(0, MAX_ITEMS)) {
    const activity = r.strava?.state === 'done' ? (r.strava.activityId ?? null) : null;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO rides (user_id, id, started_at, json, strava_activity_id, deleted, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(user_id, id) DO UPDATE SET started_at = ?3, json = ?4, strava_activity_id = COALESCE(?5, rides.strava_activity_id), deleted = ?6, updated_at = ?7
         WHERE excluded.updated_at > rides.updated_at`,
      ).bind(uid, r.id, r.startedAt, JSON.stringify(r), activity, r.deleted ? 1 : 0, r.updatedAt),
    );
    applied.rides++;
  }
  if (req.settings && typeof req.settings.updatedAt === 'number') {
    stmts.push(
      env.DB.prepare(
        'UPDATE users SET settings_json = ?1, settings_updated_at = ?2, updated_at = ?3 WHERE id = ?4 AND settings_updated_at < ?2',
      ).bind(JSON.stringify(req.settings.value), req.settings.updatedAt, now, uid),
    );
    applied.settings = true;
  }
  if (stmts.length) await env.DB.batch(stmts);

  const rows = async (table: string) =>
    (
      await env.DB.prepare(
        `SELECT json FROM ${table} WHERE user_id = ?1 AND updated_at > ?2 ORDER BY updated_at LIMIT ${MAX_ITEMS}`,
      )
        .bind(uid, since)
        .all<{ json: string }>()
    ).results.map((r) => JSON.parse(r.json) as unknown);
  const routeRows = (
    await env.DB.prepare(
      `SELECT meta_json FROM routes WHERE user_id = ?1 AND updated_at > ?2 ORDER BY updated_at LIMIT ${MAX_ITEMS}`,
    )
      .bind(uid, since)
      .all<{ meta_json: string }>()
  ).results.map((r) => JSON.parse(r.meta_json) as unknown);
  const u = await env.DB.prepare('SELECT settings_json, settings_updated_at FROM users WHERE id = ?1')
    .bind(uid)
    .first<{ settings_json: string | null; settings_updated_at: number }>();
  return {
    serverTime: now,
    workouts: await rows('workouts'),
    plans: await rows('plans'),
    routes: routeRows,
    rides: await rows('rides'),
    settings:
      u?.settings_json && u.settings_updated_at > since
        ? { value: JSON.parse(u.settings_json) as Record<string, unknown>, updatedAt: u.settings_updated_at }
        : null,
    applied,
  };
}
