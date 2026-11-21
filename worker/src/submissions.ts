/**
 * Public routes proposed by riders (SPEC §8.5).
 *
 * The rider's browser builds the processed route and its terrain file (the Worker only stores them, so this
 * fits the Workers Free CPU limit). A submission e-mails the admin; the admin approves or rejects it on
 * /admin/routen; approved routes are listed for everyone under /api/public-routes.
 */
import type { Context, Hono } from 'hono';
import type { Env } from './env';

type AppEnv = { Bindings: Env; Variables: { userId: string } };
type Mw = (c: Context<AppEnv>, next: () => Promise<void>) => Promise<Response | void>;

/** Proposals per rider in any 24 h window (the admin is exempt). */
export const SUBMISSIONS_PER_DAY = 5;
export const MAX_ROUTE_BYTES = 5 * 1024 * 1024;
/** Terrain with buildings: ≈ 2 MB for 36 km along a lake with towns; long city routes need more. */
export const MAX_TERRAIN_BYTES = 32 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

export type SubmissionStatus = 'pending' | 'approved' | 'rejected';

interface Row {
  id: string;
  user_id: string;
  route_id: string;
  name: string;
  note: string | null;
  distance_m: number;
  ascent_m: number;
  start_lat: number;
  start_lon: number;
  route_bytes: number;
  terrain_bytes: number;
  status: SubmissionStatus;
  reason: string | null;
  created_at: number;
  decided_at: number | null;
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

export function isAdmin(env: Env, uid: string | null | undefined): boolean {
  if (!uid) return false;
  return (env.ADMIN_USER_IDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(uid);
}

/** Validates the metadata sent with a submission; returns an error code or the cleaned metadata. */
export function parseMeta(raw: unknown): SubmissionMeta | string {
  if (!raw || typeof raw !== 'object') return 'bad_meta';
  const m = raw as Record<string, unknown>;
  const name = typeof m.name === 'string' ? m.name.trim().replace(/\s+/g, ' ') : '';
  const note = typeof m.note === 'string' ? m.note.trim().slice(0, 500) : '';
  const num = (k: string) => (typeof m[k] === 'number' && Number.isFinite(m[k]) ? (m[k] as number) : NaN);
  const routeId = typeof m.routeId === 'string' ? m.routeId : '';
  if (!/^[\w-]{1,80}$/.test(routeId)) return 'bad_route_id';
  if (name.length < 2 || name.length > 80) return 'bad_name';
  const distanceM = num('distanceM');
  const ascentM = num('ascentM');
  const startLat = num('startLat');
  const startLon = num('startLon');
  if (!(distanceM >= 500 && distanceM <= 400_000)) return 'bad_distance';
  if (!(ascentM >= 0 && ascentM <= 20_000)) return 'bad_ascent';
  // Switzerland (with a margin); the terrain comes from swisstopo.
  if (!(startLat >= 45.6 && startLat <= 48.0 && startLon >= 5.7 && startLon <= 10.7))
    return 'outside_switzerland';
  return { routeId, name, ...(note ? { note } : {}), distanceM, ascentM, startLat, startLon };
}

function newId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
}

const fileKey = (id: string, what: 'route' | 'terrain') =>
  `submissions/${id}/${what === 'route' ? 'route.json' : 'terrain.bin'}`;

function publicView(r: Row) {
  return {
    id: r.id,
    name: r.name,
    distanceM: r.distance_m,
    ascentM: r.ascent_m,
    approvedAt: r.decided_at ?? r.created_at,
    // The proposer's own route id (a content hash): their copy is replaced by this public route and can no
    // longer be deleted.
    sourceRouteId: r.route_id,
  };
}

function ownView(r: Row) {
  return {
    id: r.id,
    routeId: r.route_id,
    name: r.name,
    status: r.status,
    reason: r.reason,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
  };
}

function adminView(r: Row & { display_name: string | null }) {
  return {
    ...ownView(r),
    userId: r.user_id,
    userName: r.display_name ?? r.user_id,
    note: r.note,
    distanceM: r.distance_m,
    ascentM: r.ascent_m,
    startLat: r.start_lat,
    startLon: r.start_lon,
    routeBytes: r.route_bytes,
    terrainBytes: r.terrain_bytes,
  };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** E-mail to the admin about a new proposal. Never fails the request. */
async function notifyAdmin(
  env: Env,
  sub: SubmissionMeta & { id: string },
  userName: string,
): Promise<boolean> {
  if (!env.EMAIL || !env.ADMIN_EMAIL || !env.MAIL_FROM) return false;
  const link = `${env.APP_ORIGIN}/admin/routen?id=${sub.id}`;
  const km = (sub.distanceM / 1000).toFixed(1);
  const hm = Math.round(sub.ascentM);
  const text = [
    `${userName} schlägt eine Route für alle vor:`,
    '',
    `${sub.name} – ${km} km, ${hm} hm`,
    ...(sub.note ? ['', `Notiz: ${sub.note}`] : []),
    '',
    `Prüfen und freischalten: ${link}`,
  ].join('\n');
  const html =
    `<p>${escapeHtml(userName)} schlägt eine Route für alle vor:</p>` +
    `<p><strong>${escapeHtml(sub.name)}</strong> – ${km} km, ${hm} hm</p>` +
    (sub.note ? `<p>Notiz: ${escapeHtml(sub.note)}</p>` : '') +
    `<p><a href="${escapeHtml(link)}">Prüfen und freischalten</a></p>`;
  try {
    await env.EMAIL.send({
      from: { name: 'VeloStube', email: env.MAIL_FROM },
      to: env.ADMIN_EMAIL,
      subject: `Neue Route vorgeschlagen: ${sub.name}`,
      text,
      html,
    });
    return true;
  } catch (err) {
    console.warn('route submission e-mail failed', err);
    return false;
  }
}

export function submissionRoutes(app: Hono<AppEnv>, auth: Mw): void {
  const admin: Mw = async (c, next) => {
    if (!isAdmin(c.env, c.get('userId'))) return c.json({ error: 'forbidden' }, 403);
    await next();
  };

  // ---- rider: propose a route ----
  app.post('/api/route-submissions', auth, async (c) => {
    const uid = c.get('userId');
    let form: FormData;
    try {
      form = await c.req.raw.formData();
    } catch {
      return c.json({ error: 'bad_form' }, 400);
    }
    let metaRaw: unknown = null;
    try {
      metaRaw = JSON.parse(String(form.get('meta') ?? ''));
    } catch {
      /* handled below */
    }
    const meta = parseMeta(metaRaw);
    if (typeof meta === 'string') return c.json({ error: meta }, 400);
    const route = form.get('route');
    const terrain = form.get('terrain');
    if (!(route instanceof File) || !(terrain instanceof File))
      return c.json({ error: 'files_missing' }, 400);
    if (route.size < 100 || route.size > MAX_ROUTE_BYTES) return c.json({ error: 'route_size' }, 413);
    if (terrain.size < 1000 || terrain.size > MAX_TERRAIN_BYTES)
      return c.json({ error: 'terrain_size' }, 413);
    const head = new Uint8Array(await route.slice(0, 1).arrayBuffer());
    if (head[0] !== 0x7b) return c.json({ error: 'route_not_json' }, 400);

    if (!isAdmin(c.env, uid)) {
      const recent = await c.env.DB.prepare(
        'SELECT COUNT(*) AS n FROM route_submissions WHERE user_id = ?1 AND created_at > ?2',
      )
        .bind(uid, Date.now() - DAY_MS)
        .first<{ n: number }>();
      if ((recent?.n ?? 0) >= SUBMISSIONS_PER_DAY)
        return c.json({ error: 'limit', limit: SUBMISSIONS_PER_DAY }, 429);
    }
    const open = await c.env.DB.prepare(
      "SELECT id FROM route_submissions WHERE user_id = ?1 AND route_id = ?2 AND status IN ('pending', 'approved')",
    )
      .bind(uid, meta.routeId)
      .first<{ id: string }>();
    if (open) return c.json({ error: 'already_submitted', id: open.id }, 409);

    const id = newId();
    const now = Date.now();
    await c.env.BUCKET.put(fileKey(id, 'route'), route.stream(), {
      httpMetadata: { contentType: 'application/json' },
    });
    await c.env.BUCKET.put(fileKey(id, 'terrain'), terrain.stream(), {
      httpMetadata: { contentType: 'application/octet-stream' },
    });
    await c.env.DB.prepare(
      `INSERT INTO route_submissions (id, user_id, route_id, name, note, distance_m, ascent_m, start_lat, start_lon,
         route_bytes, terrain_bytes, status, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'pending', ?12)`,
    )
      .bind(
        id,
        uid,
        meta.routeId,
        meta.name,
        meta.note ?? null,
        meta.distanceM,
        meta.ascentM,
        meta.startLat,
        meta.startLon,
        route.size,
        terrain.size,
        now,
      )
      .run();
    const user = await c.env.DB.prepare('SELECT display_name FROM users WHERE id = ?1')
      .bind(uid)
      .first<{ display_name: string }>();
    const notified = await notifyAdmin(c.env, { ...meta, id }, user?.display_name ?? 'Jemand');
    return c.json({ ok: true, id, status: 'pending', notified }, 201);
  });

  app.get('/api/route-submissions/mine', auth, async (c) => {
    const rows = await c.env.DB.prepare(
      'SELECT * FROM route_submissions WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 100',
    )
      .bind(c.get('userId'))
      .all<Row>();
    return c.json({ submissions: rows.results.map(ownView), limitPerDay: SUBMISSIONS_PER_DAY });
  });

  // ---- everyone: approved routes ----
  app.get('/api/public-routes', async (c) => {
    const rows = await c.env.DB.prepare(
      "SELECT * FROM route_submissions WHERE status = 'approved' ORDER BY decided_at",
    ).all<Row>();
    // Short: after an approval the proposer's copy is replaced by the public route within a minute.
    c.header('Cache-Control', 'public, max-age=60');
    return c.json({ routes: rows.results.map(publicView) });
  });

  const publicFile = (what: 'route' | 'terrain') => async (c: Context<AppEnv>) => {
    const id = c.req.param('id') ?? '';
    const row = await c.env.DB.prepare(
      "SELECT id FROM route_submissions WHERE id = ?1 AND status = 'approved'",
    )
      .bind(id)
      .first<{ id: string }>();
    if (!row) return c.json({ error: 'not_found' }, 404);
    const obj = await c.env.BUCKET.get(fileKey(id, what));
    if (!obj) return c.json({ error: 'not_found' }, 404);
    return new Response(obj.body, {
      headers: {
        'Content-Type': what === 'route' ? 'application/json' : 'application/octet-stream',
        // A submission's files never change (a new version is a new submission).
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  };
  app.get('/api/public-routes/:id/route', publicFile('route'));
  app.get('/api/public-routes/:id/terrain', publicFile('terrain'));

  // ---- admin ----
  app.get('/api/admin/route-submissions', auth, admin, async (c) => {
    const status = c.req.query('status');
    const where = status && ['pending', 'approved', 'rejected'].includes(status) ? 'WHERE s.status = ?1' : '';
    const stmt = c.env.DB.prepare(
      `SELECT s.*, u.display_name FROM route_submissions s LEFT JOIN users u ON u.id = s.user_id ${where}
       ORDER BY s.created_at DESC LIMIT 200`,
    );
    const rows = await (where ? stmt.bind(status) : stmt).all<Row & { display_name: string | null }>();
    return c.json({ submissions: rows.results.map(adminView) });
  });

  const adminFile = (what: 'route' | 'terrain') => async (c: Context<AppEnv>) => {
    const obj = await c.env.BUCKET.get(fileKey(c.req.param('id') ?? '', what));
    if (!obj) return c.json({ error: 'not_found' }, 404);
    return new Response(obj.body, {
      headers: {
        'Content-Type': what === 'route' ? 'application/json' : 'application/octet-stream',
        'Cache-Control': 'private, max-age=3600',
      },
    });
  };
  app.get('/api/admin/route-submissions/:id/route', auth, admin, adminFile('route'));
  app.get('/api/admin/route-submissions/:id/terrain', auth, admin, adminFile('terrain'));

  /** approve (optionally renamed) · reject (with a reason for the rider) · withdraw (approved → rejected). */
  app.post('/api/admin/route-submissions/:id/decision', auth, admin, async (c) => {
    const id = c.req.param('id') ?? '';
    const body = (await c.req.json().catch(() => ({}))) as {
      action?: string;
      name?: string;
      reason?: string;
    };
    const row = await c.env.DB.prepare('SELECT * FROM route_submissions WHERE id = ?1').bind(id).first<Row>();
    if (!row) return c.json({ error: 'not_found' }, 404);
    const now = Date.now();
    if (body.action === 'approve') {
      const name = (body.name ?? row.name).trim().replace(/\s+/g, ' ');
      if (name.length < 2 || name.length > 80) return c.json({ error: 'bad_name' }, 400);
      await c.env.DB.prepare(
        "UPDATE route_submissions SET status = 'approved', name = ?2, reason = NULL, decided_at = ?3 WHERE id = ?1",
      )
        .bind(id, name, now)
        .run();
    } else if (body.action === 'reject' || body.action === 'withdraw') {
      const reason = (body.reason ?? '').trim().slice(0, 300) || null;
      await c.env.DB.prepare(
        "UPDATE route_submissions SET status = 'rejected', reason = ?2, decided_at = ?3 WHERE id = ?1",
      )
        .bind(id, reason, now)
        .run();
    } else {
      return c.json({ error: 'bad_action' }, 400);
    }
    const updated = await c.env.DB.prepare(
      'SELECT s.*, u.display_name FROM route_submissions s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?1',
    )
      .bind(id)
      .first<Row & { display_name: string | null }>();
    return c.json(adminView(updated!));
  });
}
