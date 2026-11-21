// An own route approved for everyone is listed once, as the public route, and can no longer be deleted.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProcessedRoute } from '@/routes/model';

const approved = vi.hoisted(() => ({
  routes: [] as {
    id: string;
    name: string;
    distanceM: number;
    ascentM: number;
    approvedAt: number;
    sourceRouteId?: string;
  }[],
}));

vi.mock('@/routes/builtin/load', () => ({
  DEFAULT_ROUTE_ID: 'builtin-x',
  isBuiltinRouteId: (id: string | null | undefined) => !!id && id.startsWith('builtin-'),
  loadAllBuiltinRoutes: async () => [],
  loadBuiltinRoute: () => undefined,
}));

vi.mock('@/sync/api', () => ({
  api: {
    publicRoutes: async () => ({ routes: approved.routes }),
    publicRoute: async () => fakeRoute('route-own', 'Mein Pass'),
  },
}));

function fakeRoute(id: string, name: string, updatedAt = 1): ProcessedRoute {
  return {
    id,
    meta: { name, distanceM: 12_000, ascentM: 400, createdAt: 1, elevationSource: 'swisstopo' },
    updatedAt,
  } as unknown as ProcessedRoute;
}

const { db } = await import('@/db/db');
const { deleteRoute, listRoutes } = await import('@/routes/library');
const { refreshPublicRoutes } = await import('@/routes/public');

describe('approved own routes', () => {
  beforeEach(async () => {
    await db.routes.clear();
    await db.publicRoutes.clear();
    approved.routes = [];
    refreshPublicRoutes();
    await db.routes.put(fakeRoute('route-own', 'Mein Pass', 2));
    await db.routes.put(fakeRoute('route-other', 'Anderer', 1));
  });

  it('own routes stay deletable while not approved', async () => {
    expect((await listRoutes()).map((r) => r.id)).toEqual(['route-own', 'route-other']);
    await deleteRoute('route-own');
    expect((await db.routes.get('route-own'))?.deleted).toBe(true);
  });

  it('after approval the own copy is replaced by the public route and cannot be deleted', async () => {
    approved.routes = [
      {
        id: 'sub1',
        name: 'Pass für alle',
        distanceM: 12_000,
        ascentM: 400,
        approvedAt: 5,
        sourceRouteId: 'route-own',
      },
    ];
    refreshPublicRoutes();
    const list = await listRoutes();
    expect(list.map((r) => r.id)).toEqual(['public-sub1', 'route-other']);
    expect(list[0]!.meta).toMatchObject({ public: true, name: 'Pass für alle', sourceRouteId: 'route-own' });

    await deleteRoute('route-own');
    await deleteRoute('public-sub1');
    expect((await db.routes.get('route-own'))?.deleted).toBeFalsy();
    expect((await listRoutes()).map((r) => r.id)).toEqual(['public-sub1', 'route-other']);

    // withdrawn: the own copy is back and deletable again
    approved.routes = [];
    refreshPublicRoutes();
    expect((await listRoutes()).map((r) => r.id)).toEqual(['route-own', 'route-other']);
  });
});
