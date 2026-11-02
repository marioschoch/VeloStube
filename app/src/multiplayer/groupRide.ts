import { create } from 'zustand';
import { launchRide } from '@/ride/launch';
import { getSettings } from '@/store/settings';
import type { Course } from '@/routes/course';
import { setOthersProvider, setSelfLaneProvider } from '@/world/others';
import { mp, type RemoteView } from './client';

interface RemoteHudState {
  riders: (RemoteView & { lat: number; lon: number })[];
  active: boolean;
}

/** Remote riders for React (minimap, rider list), refreshed at 4 Hz. */
export const useRemoteHud = create<RemoteHudState>(() => ({ riders: [], active: false }));

let ticker: ReturnType<typeof setInterval> | null = null;
let hudTimer: ReturnType<typeof setInterval> | null = null;

/** Start the local ride for a group ride: everyone starts at d = 0 (SPEC §12.1). */
export function startGroupRide(course: Course): void {
  const session = launchRide({ course, mode: getSettings().defaultFreeRideMode, draft: () => mp.draft() });
  mp.startStreaming(course);
  setOthersProvider(() => mp.renders());
  setSelfLaneProvider(() => mp.myLane());
  ticker = setInterval(() => mp.tick(), 50);
  hudTimer = setInterval(() => {
    useRemoteHud.setState({
      active: true,
      riders: mp.remote.map((r) => {
        const s = course.sample(r.d);
        return { ...r, lat: s.lat, lon: s.lon };
      }),
    });
  }, 250);
  session.onFinish(() => stopGroupRide());
}

export function stopGroupRide(): void {
  if (ticker) clearInterval(ticker);
  if (hudTimer) clearInterval(hudTimer);
  ticker = null;
  hudTimer = null;
  setOthersProvider(null);
  setSelfLaneProvider(null);
  useRemoteHud.setState({ riders: [], active: false });
  mp.leave();
}
