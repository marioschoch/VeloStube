import { useSettings } from './store/settings';
import { hub } from './devices/hub';
import { registerRideHooks } from './ride/launch';

let started = false;

/** One-time app startup: load local state, reconnect remembered devices. */
export async function bootstrap(): Promise<void> {
  if (started) return;
  started = true;
  registerRideHooks();
  await useSettings.getState().load();
  void hub.autoReconnectAll();
}
