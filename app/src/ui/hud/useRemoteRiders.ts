/** Remote riders for the HUD (minimap, rider list). Populated by the multiplayer client in P7. */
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
  return EMPTY;
}

const EMPTY: RemoteRiderView[] = [];
