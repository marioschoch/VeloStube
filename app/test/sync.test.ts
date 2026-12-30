import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/db/db';
import { useAccount } from '@/store/account';
import { useSettings } from '@/store/settings';
import { samplesFromFit, syncNow, loadRideSamples } from '@/sync/sync';
import { stravaErrorStatus, stravaTitle, uploadRideToStrava } from '@/sync/strava';
import { encodeRideFit } from '@/ride/fit';
import { summarize } from '@/ride/metrics';
import type { RideRecord, RideSample } from '@/ride/model';

function ride(id: string, updatedAt: number): { r: RideRecord; samples: RideSample[] } {
  const t0 = Date.UTC(2026, 10, 1, 17);
  const samples: RideSample[] = Array.from({ length: 30 }, (_, i) => ({
    t: t0 + i * 1000,
    el: i + 1,
    power: 200,
    cadence: 90,
    hr: 140,
    speed: 9,
    dist: (i + 1) * 9,
    alt: 500,
    lat: 46.9,
    lon: 7.4,
    grade: 0,
    gear: 11,
    mode: 'vs' as const,
    gSend: 1.5,
    pReq: 199,
  }));
  return {
    r: {
      id,
      name: 'Fahrt',
      startedAt: t0,
      endedAt: t0 + 30_000,
      laps: [],
      summary: summarize(samples, 250),
      strava: { state: 'none' },
      updatedAt,
    },
    samples,
  };
}

let calls: { url: string; method: string; body: unknown }[] = [];
let syncResponse: unknown;
let uploadPolls = 0;
let pollError: string | null = null;
let photoSlots = 0;

beforeEach(async () => {
  calls = [];
  uploadPolls = 0;
  pollError = null;
  photoSlots = 0;
  await Promise.all([
    db.workouts.clear(),
    db.plans.clear(),
    db.rides.clear(),
    db.rideData.clear(),
    db.routes.clear(),
    db.kv.clear(),
    db.rideShots.clear(),
  ]);
  useAccount.setState({
    status: 'loggedIn',
    me: { id: 'strava:1', name: 'Mario M.', avatarUrl: null, athleteId: 1, stravaConnected: true },
  });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    calls.push({ url, method, body });
    if (url.startsWith('/api/sync')) return Response.json(syncResponse);
    if (url.startsWith('/api/routes/') && method === 'PUT')
      return Response.json({ ok: true, key: 'routes/x.json' });
    if (url.startsWith('/api/rides/') && method === 'PUT')
      return Response.json({ ok: true, key: 'fit/x.fit' });
    if (url.startsWith('/api/rides/remote-1/fit')) {
      const { r, samples } = ride('remote-1', 1);
      return new Response(new Uint8Array(encodeRideFit(r, samples)));
    }
    if (url.startsWith('/api/strava/upload?'))
      return Response.json({ id: 77, status: 'processing', error: null, activity_id: null });
    if (url === '/api/strava/upload/77/photos')
      return Response.json({ uploaded: (body as FormData).getAll('photo').length });
    if (url.startsWith('/api/strava/upload/77')) {
      uploadPolls++;
      if (pollError) return Response.json({ id: 77, status: 'error', error: pollError, activity_id: null });
      return Response.json({
        id: 77,
        status: 'ready',
        error: null,
        activity_id: uploadPolls >= 2 ? 555 : null,
        photo_slots: photoSlots,
      });
    }
    return new Response('nope', { status: 404 });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  useAccount.setState({ status: 'unknown', me: null });
});

describe('sync engine', () => {
  it('pushes local changes (FIT to R2 first) and applies newer remote rows (LWW)', async () => {
    const { r, samples } = ride('local-1', 100);
    await db.rides.put(r);
    await db.rideData.put({ rideId: r.id, samples, fit: encodeRideFit(r, samples) });
    await db.workouts.put({ id: 'w1', name: 'Lokal', tags: [], steps: [], updatedAt: 500 });
    syncResponse = {
      serverTime: 1000,
      workouts: [
        { id: 'w1', name: 'Älter auf dem Server', tags: [], steps: [], updatedAt: 400 },
        { id: 'w2', name: 'Von anderem Gerät', tags: [], steps: [], updatedAt: 900 },
      ],
      plans: [],
      routes: [],
      rides: [],
      settings: { value: { ...useSettings.getState().settings, ftp: 271 }, updatedAt: Date.now() + 10_000 },
    };
    await syncNow();
    const fitPut = calls.find((c) => c.url === '/api/rides/local-1/fit')!;
    expect(fitPut.method).toBe('PUT');
    const syncCall = calls.find((c) => c.url === '/api/sync')!;
    expect((syncCall.body as { since: number }).since).toBe(0);
    expect((syncCall.body as { rides: { id: string }[] }).rides.map((x) => x.id)).toEqual(['local-1']);
    expect((await db.workouts.get('w1'))!.name).toBe('Lokal'); // local is newer
    expect((await db.workouts.get('w2'))!.name).toBe('Von anderem Gerät');
    expect(useSettings.getState().settings.ftp).toBe(271);
    expect((await db.kv.get('lastSyncAt'))!.value).toBe(1000);
    expect((await db.rides.get('local-1'))!.remoteKey).toBe('fit/x.fit');
    expect(useAccount.getState().lastSyncAt).toBe(1000);
  });

  it('only sends rows changed since the last sync', async () => {
    await db.kv.put({ key: 'lastSyncAt', value: 600 });
    await db.workouts.bulkPut([
      { id: 'old', name: 'a', tags: [], steps: [], updatedAt: 500 },
      { id: 'new', name: 'b', tags: [], steps: [], updatedAt: 700 },
    ]);
    syncResponse = { serverTime: 2000, workouts: [], plans: [], routes: [], rides: [], settings: null };
    await syncNow();
    const body = calls.find((c) => c.url === '/api/sync')!.body as {
      workouts: { id: string }[];
      since: number;
    };
    expect(body.since).toBe(600);
    expect(body.workouts.map((w) => w.id)).toEqual(['new']);
  });

  it('does nothing in guest mode', async () => {
    useAccount.setState({ status: 'guest', me: null });
    await syncNow();
    expect(calls).toHaveLength(0);
  });

  it('decodes samples of a ride from another device from its FIT in R2', async () => {
    const samples = await loadRideSamples('remote-1');
    expect(samples).toHaveLength(30);
    expect(samples[5]).toMatchObject({ power: 200, cadence: 90, hr: 140, gear: 11, pReq: 199 });
    expect(samples[5]!.gSend).toBeCloseTo(1.5, 4);
    expect(await db.rideData.get('remote-1')).toBeDefined();
  });

  it('samplesFromFit round-trips our own FIT', () => {
    const { r, samples } = ride('x', 1);
    const back = samplesFromFit(encodeRideFit(r, samples));
    expect(back[10]!.dist).toBeCloseTo(samples[10]!.dist, 1);
    expect(back[10]!.lat).toBeCloseTo(46.9, 5);
  });
});

describe('Strava upload flow', () => {
  it('names the activity after the route and the site', () => {
    const { r } = ride('t', 1);
    expect(stravaTitle({ ...r, routeName: 'Rund um den Zugersee', workoutName: 'Z2' })).toBe(
      'Rund um den Zugersee - velostube.cc',
    );
    expect(stravaTitle({ ...r, workoutName: 'Z2' })).toBe('Z2 - velostube.cc');
    expect(stravaTitle(r)).toBe('Fahrt - velostube.cc');
  });

  it('uploads the FIT and polls until the activity id arrives', async () => {
    const { r, samples } = ride('ride-s', 1);
    await db.rides.put(r);
    await db.rideData.put({ rideId: r.id, samples, fit: encodeRideFit(r, samples) });
    const statuses: string[] = [];
    const st = await uploadRideToStrava(r, { pollMs: 1, onStatus: (s) => statuses.push(s.state) });
    expect(st).toEqual({ state: 'done', activityId: 555 });
    expect(statuses).toEqual(['uploading', 'done']);
    const up = calls.find((c) => c.url.startsWith('/api/strava/upload?'))!;
    expect(up.url).toContain('rideId=ride-s');
    expect((await db.rides.get('ride-s'))!.strava).toEqual({ state: 'done', activityId: 555 });
  });

  it('adds the pictures of the ride only when Strava takes them from this app', async () => {
    const send = async (id: string) => {
      const { r, samples } = ride(id, 1);
      await db.rides.put(r);
      await db.rideData.put({ rideId: r.id, samples, fit: encodeRideFit(r, samples) });
      const jpeg = new Uint8Array([0xff, 0xd8]);
      await db.rideShots.put({
        rideId: r.id,
        shots: [
          { el: 30, jpeg },
          { el: 60, jpeg },
        ],
      });
      uploadPolls = 0;
      return uploadRideToStrava(r, { pollMs: 1 });
    };
    expect(await send('no-slots')).toEqual({ state: 'done', activityId: 555 });
    expect(calls.some((c) => c.url.endsWith('/photos'))).toBe(false);
    photoSlots = 5;
    expect(await send('slots')).toEqual({ state: 'done', activityId: 555, photos: 2 });
  });

  it('treats a duplicate as uploaded and links the existing activity', async () => {
    const { r, samples } = ride('ride-dup', 1);
    await db.rides.put(r);
    await db.rideData.put({ rideId: r.id, samples, fit: encodeRideFit(r, samples) });
    pollError =
      "ride-dup.fit duplicate of <a href='/activities/20860621748' target='_blank'>45' Z2 (VeloStube)</a>";
    const st = await uploadRideToStrava(r, { pollMs: 1 });
    expect(st).toEqual({ state: 'done', activityId: 20860621748 });
    expect((await db.rides.get('ride-dup'))!.strava).toEqual({ state: 'done', activityId: 20860621748 });
  });

  it('uploads a ride only once when the button is pressed during the auto upload', async () => {
    const { r, samples } = ride('ride-once', 1);
    await db.rides.put(r);
    await db.rideData.put({ rideId: r.id, samples, fit: encodeRideFit(r, samples) });
    const [a, b] = await Promise.all([
      uploadRideToStrava(r, { pollMs: 1 }),
      uploadRideToStrava(r, { pollMs: 1 }),
    ]);
    expect(a).toEqual({ state: 'done', activityId: 555 });
    expect(b).toEqual(a);
    // A stale record (state "none") of a ride that is already on Strava does not upload again.
    expect(await uploadRideToStrava(r, { pollMs: 1 })).toEqual({ state: 'done', activityId: 555 });
    expect(calls.filter((c) => c.url.startsWith('/api/strava/upload?'))).toHaveLength(1);
  });

  it('parses both duplicate formats and strips HTML from other errors', () => {
    expect(stravaErrorStatus('x.fit duplicate of activity 123456')).toEqual({
      state: 'done',
      activityId: 123456,
    });
    expect(stravaErrorStatus('Improperly formatted data. <a href="/help">Help</a>')).toEqual({
      state: 'error',
      message: 'Improperly formatted data. Help',
    });
  });
});
