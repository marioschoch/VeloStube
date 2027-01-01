import { getSettings } from '@/store/settings';
import type { RideMode } from '@/store/settingsModel';

/** The rider's default mode for free riding. Virtual gears work with any controller, the keyboard or by touch. */
export function freeRideMode(): RideMode {
  return getSettings().freeRideMode;
}
