import { useDevices, type DeviceStatus } from '@/store/devices';
import { getSettings } from '@/store/settings';
import type { RideMode } from '@/store/settingsModel';

/** Virtual gears need a connected Zwift Click; without one the ride falls back to SIM. */
export function usableMode(mode: RideMode, click: Pick<DeviceStatus, 'state'>): RideMode {
  return mode === 'vs' && click.state !== 'connected' ? 'sim' : mode;
}

/** The rider's default mode for free riding, as far as the connected devices allow it. */
export function freeRideMode(): RideMode {
  return usableMode(getSettings().freeRideMode, useDevices.getState().click);
}
