import { useRemoteHud } from '@/multiplayer/groupRide';

/** Remote riders for the HUD (minimap, rider list). */
export interface RemoteRiderView {
  id: string;
  name: string;
  color: string;
  lat: number;
  lon: number;
  gapSec: number;
  connected: boolean;
}

export function useRemoteRiders(): RemoteRiderView[] {
  return useRemoteHud((s) => s.riders);
}
