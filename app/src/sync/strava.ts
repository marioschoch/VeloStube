/**
 * Strava upload flow (SPEC §11.2/11.3): POST the FIT via the Worker, poll until there is an activity id or an
 * error. Policy (default "ask"): Mario also records on his Edge → Garmin → Strava would create duplicates.
 */
import { tr } from '@/ui/i18n';
import { db } from '@/db/db';
import type { RideRecord, StravaStatus } from '@/ride/model';
import { loadShots } from '@/ride/screenshots';
import { api, type StravaUploadStatus } from './api';

export const STRAVA_ACTIVITY_URL = (id: number) => `https://www.strava.com/activities/${id}`;

/** Where the rider adds the pictures while Strava does not take them from this app. */
export const STRAVA_EDIT_URL = (id: number) => `${STRAVA_ACTIVITY_URL(id)}/edit`;

async function setStatus(rideId: string, strava: StravaStatus): Promise<void> {
  await db.rides.update(rideId, { strava, updatedAt: Date.now() });
}

/** Activity title: the route (without one: the workout, else the ride's own name) and the site. */
export function stravaTitle(r: RideRecord): string {
  return `${r.routeName ?? r.workoutName ?? r.name} - velostube.cc`;
}

export function rideDescription(r: RideRecord): string {
  const s = r.summary;
  const parts = [
    `VeloStube indoor ride${r.routeName ? ` – ${r.routeName}` : ''}${r.workoutName ? ` – ${r.workoutName}` : ''}`,
    `NP ${Math.round(s.np)} W · IF ${s.if.toFixed(2)} · TSS ${Math.round(s.tss)}`,
  ];
  return parts.join('\n');
}

/** Strava's error for a ride it already has names the existing activity (as an HTML link or "activity <id>"). */
const DUPLICATE_RE = /duplicate of\b.*?(?:\/activities\/|activity\s+)(\d+)/i;

/** Strava upload error → status: a duplicate means the ride is on Strava; other messages lose Strava's HTML. */
export function stravaErrorStatus(message: string): StravaStatus {
  const dup = DUPLICATE_RE.exec(message);
  if (dup) return { state: 'done', activityId: Number(dup[1]) };
  return { state: 'error', message: message.replace(/<[^>]*>/g, '').trim() };
}

type UploadOpts = { pollMs?: number; maxPolls?: number; onStatus?: (s: StravaStatus) => void };

// One upload per ride at a time: the auto upload and the summary page's button must not both POST the FIT.
const inFlight = new Map<string, Promise<StravaStatus>>();

export function uploadRideToStrava(ride: RideRecord, opts: UploadOpts = {}): Promise<StravaStatus> {
  const running = inFlight.get(ride.id);
  if (running) return running;
  const p = upload(ride, opts).finally(() => inFlight.delete(ride.id));
  inFlight.set(ride.id, p);
  return p;
}

/** The activity exists: add the ride's pictures if Strava takes them from this app, as it does from Zwift. */
async function finished(rideId: string, up: StravaUploadStatus, activityId: number): Promise<StravaStatus> {
  const done: StravaStatus = { state: 'done', activityId };
  if (!up.photo_slots) return done;
  try {
    const shots = await loadShots(rideId);
    if (!shots.length) return done;
    const { uploaded } = await api.stravaPhotos(
      up.id,
      shots.map((s) => s.jpeg),
    );
    return uploaded ? { ...done, photos: uploaded } : done;
  } catch (err) {
    console.warn('pictures not added to Strava', err); // the ride itself is there
    return done;
  }
}

async function upload(ride: RideRecord, opts: UploadOpts): Promise<StravaStatus> {
  // The caller's record can be stale (the page loaded it before a background upload finished).
  const current = (await db.rides.get(ride.id))?.strava;
  if (current?.state === 'done') return current;
  const data = await db.rideData.get(ride.id);
  if (!data?.fit) {
    const st: StravaStatus = { state: 'error', message: tr('rides.error.noFit') };
    await setStatus(ride.id, st);
    return st;
  }
  const report = async (st: StravaStatus) => {
    await setStatus(ride.id, st);
    opts.onStatus?.(st);
    return st;
  };
  try {
    const up = await api.stravaUpload(ride.id, data.fit, stravaTitle(ride), rideDescription(ride));
    await report({ state: 'uploading', uploadId: up.id });
    if (up.activity_id) return report(await finished(ride.id, up, up.activity_id));
    for (let i = 0; i < (opts.maxPolls ?? 30); i++) {
      await new Promise((r) => setTimeout(r, opts.pollMs ?? 2000));
      const st = await api.stravaUploadStatus(up.id, ride.id);
      if (st.error) return report(stravaErrorStatus(st.error));
      if (st.activity_id) return report(await finished(ride.id, st, st.activity_id));
    }
    return report({ state: 'error', message: tr('rides.error.timeout') });
  } catch (err) {
    return report(stravaErrorStatus(err instanceof Error ? err.message : String(err)));
  }
}
