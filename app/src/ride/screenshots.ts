/**
 * Pictures of the 3D world taken during a ride, to add to the Strava activity. The length of a ride is not known
 * in advance, so one is taken at 30 s, 1, 2, 4, 8 … minutes and the last two are kept: they always come from the
 * second and the last part of the ride.
 */
import { db, type RideShot } from '@/db/db';

export const FIRST_SHOT_SEC = 30;
export const MAX_SHOTS = 2;

/** Moving time (s) of the next picture after `movingSec`. */
export function nextShotAt(movingSec: number): number {
  let t = FIRST_SHOT_SEC;
  while (t <= movingSec) t *= 2;
  return t;
}

export async function saveShot(rideId: string, shot: RideShot): Promise<void> {
  await db.transaction('rw', db.rideShots, async () => {
    const shots = (await db.rideShots.get(rideId))?.shots ?? [];
    await db.rideShots.put({ rideId, shots: [...shots, shot].slice(-MAX_SHOTS) });
  });
}

export async function loadShots(rideId: string): Promise<RideShot[]> {
  return (await db.rideShots.get(rideId))?.shots ?? [];
}

/** Call right after rendering, in the same task: WebGL clears the canvas once the browser has shown it. */
export function captureShot(canvas: HTMLCanvasElement, rideId: string, movingSec: number): void {
  canvas.toBlob(
    (blob) => {
      if (!blob) return;
      void blob
        .arrayBuffer()
        .then((buf) => saveShot(rideId, { el: Math.round(movingSec), jpeg: new Uint8Array(buf) }))
        .catch((err) => console.warn('screenshot not saved', err));
    },
    'image/jpeg',
    0.9,
  );
}
