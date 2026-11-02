import type { DeviceRole } from '@/ble/types';
import type { FakeDevice } from './fakeGatt';
import { SimTrainerDevice, type SimTrainerConfig, type SimTrainerProtocol } from './SimTrainerDevice';
import { SimHrDevice } from './SimHrDevice';
import { SimClickDevice } from './SimClickDevice';

let trainer: SimTrainerDevice | null = null;
let hr: SimHrDevice | null = null;
let click: SimClickDevice | null = null;
const extra = new Map<string, FakeDevice>();

const PROTOCOL_KEY = 'velostube.simTrainer';

/** Which trainer the simulator pretends to be: `?simTrainer=fec` (Tacx FE-C) or FTMS (default), per tab. */
export function simTrainerProtocol(): SimTrainerProtocol {
  if (typeof window === 'undefined') return 'ftms';
  try {
    const q = new URLSearchParams(window.location.search).get('simTrainer');
    if (q === 'fec' || q === 'ftms') sessionStorage.setItem(PROTOCOL_KEY, q);
    return sessionStorage.getItem(PROTOCOL_KEY) === 'fec' ? 'fec' : 'ftms';
  } catch {
    return 'ftms';
  }
}

const SIM_TRAINER_NAMES: Record<SimTrainerProtocol, string> = {
  ftms: 'SIM KICKR CORE',
  fec: 'SIM Tacx Flux (FE-C)',
};

export function getSimTrainer(cfg?: Partial<SimTrainerConfig>): SimTrainerDevice {
  if (!trainer) {
    const protocol = cfg?.protocol ?? simTrainerProtocol();
    trainer = new SimTrainerDevice('sim-trainer', SIM_TRAINER_NAMES[protocol], { ...cfg, protocol });
  } else if (cfg) trainer.cfg = { ...trainer.cfg, ...cfg, protocol: trainer.cfg.protocol };
  return trainer;
}

/** Swap the simulated trainer for one speaking another protocol (disconnects the old one). */
export function setSimTrainerProtocol(protocol: SimTrainerProtocol): SimTrainerDevice {
  try {
    sessionStorage.setItem(PROTOCOL_KEY, protocol);
  } catch {
    /* private mode: per-call only */
  }
  if (trainer && trainer.cfg.protocol === protocol) return trainer;
  const massKg = trainer?.cfg.massKg;
  trainer?.gatt.disconnect();
  trainer = null;
  return getSimTrainer({ protocol, ...(massKg !== undefined ? { massKg } : {}) });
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
