import { useSettings } from './store/settings';
import { hub } from './devices/hub';
import { registerRideHooks } from './ride/launch';
import { SIM_MODE } from './env';
import { getSimTrainer } from './devices/sim/simDevices';

let started = false;

/** One-time app startup: load local state, reconnect remembered devices. */
export async function bootstrap(): Promise<void> {
  if (started) return;
  started = true;
  registerRideHooks();
  await useSettings.getState().load();
  if (SIM_MODE) {
    // Test/debug hook: inspect what the simulated trainer received.
    (window as unknown as { __swiztSim: unknown }).__swiztSim = () => {
      const t = getSimTrainer();
      return {
        mode: t.mode,
        sim: t.sim,
        ergTarget: t.ergTarget,
        commands: t.commands.length,
        power: t.power,
        cadence: t.cadence,
      };
    };
  }
  void hub.autoReconnectAll();
}
