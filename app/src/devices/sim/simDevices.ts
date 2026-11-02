import type { DeviceRole } from '@/ble/types';
import type { FakeDevice } from './fakeGatt';
import { SimTrainerDevice, type SimTrainerConfig } from './SimTrainerDevice';
import { SimHrDevice } from './SimHrDevice';
import { SimClickDevice } from './SimClickDevice';

let trainer: SimTrainerDevice | null = null;
let hr: SimHrDevice | null = null;
let click: SimClickDevice | null = null;
const extra = new Map<string, FakeDevice>();

export function getSimTrainer(cfg?: Partial<SimTrainerConfig>): SimTrainerDevice {
  if (!trainer) trainer = new SimTrainerDevice('sim-trainer', 'SIM KICKR CORE', cfg);
  else if (cfg) trainer.cfg = { ...trainer.cfg, ...cfg };
  return trainer;
}

export function getSimHr(): SimHrDevice {
  if (!hr) hr = new SimHrDevice(() => (trainer ? trainer.power : 0));
  return hr;
}

export function getSimClick(): SimClickDevice {
  if (!click) click = new SimClickDevice();
  return click;
}

/** Register additional sim devices (e.g. the simulated Zwift Click, P5). */
export function registerSimDevice(role: DeviceRole, d: FakeDevice): void {
  extra.set(role, d);
}

export function getSimDevice(role: DeviceRole): FakeDevice {
  switch (role) {
    case 'trainer':
      return getSimTrainer();
    case 'power':
      return getSimTrainer();
    case 'hr':
      return getSimHr();
    case 'click':
      return getSimClick();
    default: {
      const d = extra.get(role);
      if (!d) throw new Error(`No simulator device for role ${role}`);
      return d;
    }
  }
}

export function listSimDevices(): FakeDevice[] {
  return [getSimTrainer(), getSimHr(), getSimClick(), ...extra.values()];
}

export function findSimDevice(id: string): FakeDevice | null {
  return listSimDevices().find((d) => d.id === id) ?? null;
}
