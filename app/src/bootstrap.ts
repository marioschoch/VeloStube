import { useSettings } from './store/settings';

let started = false;

/** One-time app startup: load local state. Later phases add device auto-reconnect, sync, templates. */
export async function bootstrap(): Promise<void> {
  if (started) return;
  started = true;
  await useSettings.getState().load();
}
