/**
 * Public routes: proposals the admin approved (SPEC §8.5). Listed by the Worker, cached in IndexedDB so they
 * also work offline. Route id `public-<submission id>`; the terrain is fetched on first ride and kept.
 */
import { db } from '@/db/db';
import { api } from '@/sync/api';
import type { ProcessedRoute } from './model';

export const PUBLIC_PREFIX = 'public-';

export function isPublicRouteId(id: string | null | undefined): boolean {
  return !!id && id.startsWith(PUBLIC_PREFIX);
}

const submissionId = (routeId: string) => routeId.slice(PUBLIC_PREFIX.length);

function asPublic(
  raw: ProcessedRoute,
  info: { id: string; name: string; approvedAt: number; sourceRouteId?: string },
): ProcessedRoute {
  const { remoteKey: _remoteKey, deleted: _deleted, ...rest } = raw;
  void _remoteKey;
  void _deleted;
  return {
    ...rest,
    id: PUBLIC_PREFIX + info.id,
    meta: {
      ...raw.meta,
      name: info.name,
      public: true,
      createdAt: info.approvedAt,
      ...(info.sourceRouteId ? { sourceRouteId: info.sourceRouteId } : {}),
    },
    updatedAt: info.approvedAt,
  };
}

let listing: Promise<ProcessedRoute[]> | null = null;
let listedAt = 0;

/** Approved routes (refreshed at most once a minute); cached ones when the Worker is unreachable. */
export function listPublicRoutes(): Promise<ProcessedRoute[]> {
  if (listing && Date.now() - listedAt < 60_000) return listing;
  listedAt = Date.now();
  listing = (async () => {
    const cached = await db.publicRoutes.toArray();
    let infos;
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 5000);
      infos = (await api.publicRoutes(ctl.signal)).routes;
      clearTimeout(t);
    } catch {
      return cached.sort((a, b) => a.approvedAt - b.approvedAt).map((r) => r.route);
    }
    const out: ProcessedRoute[] = [];
    for (const info of infos) {
      const id = PUBLIC_PREFIX + info.id;
      const have = cached.find((r) => r.id === id);
      try {
        let route = have?.route;
        if (!route) route = asPublic(await api.publicRoute<ProcessedRoute>(info.id), info);
        else if (route.meta.name !== info.name || route.meta.sourceRouteId !== info.sourceRouteId) {
          const { sourceRouteId: _old, ...meta } = route.meta;
          void _old;
          route = {
            ...route,
            meta: {
              ...meta,
              name: info.name,
              ...(info.sourceRouteId ? { sourceRouteId: info.sourceRouteId } : {}),
            },
          };
        }
        if (route !== have?.route) await db.publicRoutes.put({ id, route, approvedAt: info.approvedAt });
        out.push(route);
      } catch (err) {
        console.warn('public route unavailable', info.id, err);
      }
    }
    // Withdrawn routes disappear.
    const live = new Set(infos.map((i) => PUBLIC_PREFIX + i.id));
    const gone = cached.filter((r) => !live.has(r.id)).map((r) => r.id);
    if (gone.length) await db.publicRoutes.bulkDelete(gone);
    return out;
  })();
  listing.catch(() => (listing = null));
  return listing;
}

/** Ids of own routes that became public routes: hidden from the own list and no longer deletable. */
export async function publishedSourceIds(): Promise<Set<string>> {
  const pub = await listPublicRoutes().catch(() => [] as ProcessedRoute[]);
  return new Set(pub.map((r) => r.meta.sourceRouteId).filter((x): x is string => !!x));
}

export function refreshPublicRoutes(): void {
  listing = null;
}

export async function getPublicRoute(id: string): Promise<ProcessedRoute | undefined> {
  const row = await db.publicRoutes.get(id);
  if (row) return row.route;
  return (await listPublicRoutes()).find((r) => r.id === id);
}

/** Compressed terrain of a public route: from IndexedDB, else fetched once and kept. */
export async function publicTerrainBytes(id: string): Promise<Uint8Array | null> {
  const row = await db.terrains.get(id);
  if (row) return row.bytes;
  try {
    const bytes = await api.publicTerrain(submissionId(id));
    await db.terrains.put({ routeId: id, bytes, createdAt: Date.now() });
    return bytes;
  } catch (err) {
    console.warn('public terrain unavailable', id, err);
    return null;
  }
}
