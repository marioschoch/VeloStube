import { create } from 'zustand';
import type { TrainerCaps } from '@/trainer/types';

export type ConnState = 'none' | 'connecting' | 'connected' | 'reconnecting' | 'error';
export type HubRole = 'trainer' | 'hr' | 'power' | 'cadence' | 'speed' | 'click' | 'click2';

export interface DeviceStatus {
  state: ConnState;
  name?: string;
  kind?: string;
  battery?: number | null;
  error?: string;
  simulated?: boolean;
  caps?: TrainerCaps;
  /** Controllers: start of its button names, for the button mapping. */
  buttonPrefixes?: string[];
  /** Driver not confirmed on real hardware yet. */
  experimental?: boolean;
  /** Reconnect attempt counter while reconnecting. */
  attempt?: number;
  /** Device id (for remembered-device reconnect). */
  id?: string;
}

export interface LiveData {
  t: number;
  powerW: number;
  cadenceRpm: number;
  hrBpm: number;
  /** Trainer-reported speed (not used for game physics). */
  speedKmh: number;
  /** Power is estimated from the wheel speed of a trainer without power measurement. */
  powerEstimated?: boolean;
}

interface DevicesState {
  trainer: DeviceStatus;
  hr: DeviceStatus;
  power: DeviceStatus;
  cadence: DeviceStatus;
  speed: DeviceStatus;
  click: DeviceStatus;
  /** Second controller: Zwift Play and Click V2 are two separate devices. */
  click2: DeviceStatus;
  live: LiveData;
  setStatus: (role: HubRole, patch: Partial<DeviceStatus>) => void;
  setLive: (live: LiveData) => void;
}

const none: DeviceStatus = { state: 'none' };

export const useDevices = create<DevicesState>((set) => ({
  trainer: none,
  hr: none,
  power: none,
  cadence: none,
  speed: none,
  click: none,
  click2: none,
  live: { t: 0, powerW: 0, cadenceRpm: 0, hrBpm: 0, speedKmh: 0 },
  setStatus: (role, patch) =>
    set(
      (s) =>
        ({
          [role]: patch.state === 'none' ? { state: 'none' } : { ...s[role], ...patch },
        }) as Partial<DevicesState>,
    ),
  setLive: (live) => set({ live }),
}));
