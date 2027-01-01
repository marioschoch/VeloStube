/**
 * Device hub: owns the paired devices (trainer, sensors, controllers), merges their data,
 * keeps reconnecting on link loss (the ride keeps running), and publishes status to the UI store.
 */
import { tr } from '@/ui/i18n';
import type { BleDevice, DeviceRole } from '@/ble/types';
import { Reconnector } from '@/ble/reconnect';
import { findPermittedDevice, forget, getRemembered, remember } from '@/ble/registry';
import { requestRealDevice } from '@/ble/transport';
import { SIM_MODE } from '@/env';
import { useDevices, type HubRole, type LiveData } from '@/store/devices';
import { getSettings, useSettings } from '@/store/settings';
import type { Settings } from '@/store/settingsModel';
import { BIKE } from '@/physics/bike';
import { TrainerController } from '@/trainer/controller';
import { Emitter, type AnyTrainer, type TrainerData } from '@/trainer/types';
import { CpsSensor } from './cps/CpsSensor';
import { HrSensor } from './hr/HrSensor';
import { createController } from './controllers/createController';
import { CscSensor } from './csc/CscSensor';
import { connectTrainer, NotATrainerError } from './detect';
import { estimatePowerW } from './virtualPower';
import { findSimDevice, getSimDevice } from './sim/simDevices';
import type { ButtonEvent, ConnectableController } from './click/types';
import type { RequestExtras } from '@/ble/transport';

type Sensor = HrSensor | CpsSensor | CscSensor;
type ControllerRole = 'click' | 'click2';
type SensorRole = Exclude<HubRole, 'trainer' | ControllerRole>;
const isController = (r: HubRole): r is ControllerRole => r === 'click' || r === 'click2';

const SENSORS: Record<SensorRole, new (device: BleDevice) => Sensor> = {
  hr: HrSensor,
  power: CpsSensor,
  cadence: CscSensor,
  speed: CscSensor,
};

export const HUB_ROLES: HubRole[] = ['trainer', 'power', 'cadence', 'speed', 'hr', 'click', 'click2'];

type UserConfig = { riderKg: number; bikeKg: number; wheelCircumferenceM: number };

function userConfigOf(s: Settings): UserConfig {
  return { riderKg: s.riderWeightKg, bikeKg: BIKE.massKg, wheelCircumferenceM: BIKE.wheelCircumferenceM };
}

const STALE_MS = 3000;

function errorText(err: unknown): string {
  if (err instanceof NotATrainerError) return tr('devices.error.noTrainer');
  if (!(err instanceof Error)) return String(err);
  if (err.message === 'connect-timeout') return tr('devices.error.timeout');
  if (err.message === 'no-csc') return tr('devices.error.noCsc');
  if (err.message === 'no-controller') return tr('devices.error.noController');
  if (/not enabled Web Bluetooth/i.test(err.message)) return tr('devices.error.siteBlocked');
  if (/activation timed out|Reload this page/i.test(err.message)) return tr('devices.error.reload');
  if (err.name === 'NetworkError') return tr('devices.error.network');
  return err.message;
}

export class DeviceHub {
  trainer: AnyTrainer | null = null;
  readonly sensors: Partial<Record<SensorRole, Sensor>> = {};
  readonly controllers: Partial<Record<ControllerRole, ConnectableController>> = {};
  readonly controller = new TrainerController();
  readonly buttons = new Emitter<ButtonEvent>();
  readonly trainerLog = new Emitter<string>();
  private readonly reconnectors: Partial<Record<HubRole, Reconnector>> = {};
  private readonly cleanups: Partial<Record<HubRole, (() => void)[]>> = {};
  private trainerData: TrainerData = { t: 0 };
  private sensorData: Partial<Record<SensorRole, TrainerData>> = {};
  private liveTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.controller.feedback = () => {
      const l = this.live();
      // An estimate must not steer the brake: the controller would learn from its own guess.
      return l.powerEstimated ? { ...l, powerW: 0 } : l;
    };
    this.controller.preference = () => getSettings().trainerControl;
  }

  /**
   * Merged live values. Power: trainer or power meter, as chosen in the settings (the other one fills in).
   * Cadence: own sensor → trainer → power meter. HR: strap → trainer.
   */
  live(now = Date.now()): LiveData {
    const fresh = (d: TrainerData | undefined) => (d && now - d.t < STALE_MS ? d : null);
    const tr = fresh(this.trainerData);
    const pm = fresh(this.sensorData.power);
    const cad = fresh(this.sensorData.cadence);
    const spd = fresh(this.sensorData.speed);
    const hr = fresh(this.sensorData.hr);
    const sources = getSettings().powerSource === 'meter' ? [pm, tr] : [tr, pm];
    // A device that only ever says 0 W must not hide the one that measures.
    const measured =
      sources.find((d) => d?.powerW)?.powerW ?? sources.find((d) => d?.powerW !== undefined)?.powerW;
    const speedKmh = tr?.speedKmh || spd?.speedKmh || cad?.speedKmh || 0;
    const live: LiveData = {
      t: now,
      powerW: measured ?? 0,
      // A combined speed/cadence sensor may be paired in either of the two places.
      cadenceRpm: cad?.cadenceRpm ?? spd?.cadenceRpm ?? (tr?.cadenceRpm || pm?.cadenceRpm || 0),
      hrBpm: hr?.hrBpm ?? tr?.hrBpm ?? 0,
      speedKmh,
    };
    if (measured === undefined && speedKmh > 0) {
      live.powerW = estimatePowerW(speedKmh);
      live.powerEstimated = true;
    }
    return live;
  }

  /** Show the chooser (or pick the simulator) and connect. */
  async pair(role: HubRole, opts: { sim?: boolean } & RequestExtras = {}): Promise<void> {
    const sim = opts.sim ?? SIM_MODE;
    const device = sim
      ? (getSimDevice(role) as BleDevice)
      : await requestRealDevice(role as DeviceRole, opts).catch((err: unknown) => {
          // Closing the chooser is no error; everything else should be visible.
          const cancelled =
            err instanceof Error && err.name === 'NotFoundError' && errorText(err) === err.message;
          if (!cancelled)
            useDevices.getState().setStatus(role, { state: 'error', error: errorText(err), name: '' });
          throw err;
        });
    await this.attach(role, device);
  }

  async attach(role: HubRole, device: BleDevice): Promise<void> {
    await this.detach(role, false);
    const store = useDevices.getState();
    store.setStatus(role, {
      state: 'connecting',
      name: device.name ?? '',
      simulated: !!device.simulated,
      id: device.id,
      error: undefined,
    });
    const cleanups: (() => void)[] = [];
    try {
      this.cleanups[role] = cleanups;
      if (role === 'trainer') {
        const applyUser = () => {
          const u = userConfigOf(getSettings());
          this.controller.massKg = u.riderKg + u.bikeKg;
          return u;
        };
        let logOff: (() => void) | undefined;
        const t = await connectTrainer(device, async (candidate) => {
          logOff?.();
          logOff = candidate.onLog?.((l) => this.trainerLog.emit(l));
          // FE-C page 55 / Wahoo sim init take rider + bike weight; sent on every (re)connect by the trainer.
          await candidate.setUserConfig?.(applyUser());
        });
        this.trainer = t;
        if (logOff) cleanups.push(logOff);
        cleanups.push(t.onData((d) => (this.trainerData = d)));
        cleanups.push(
          useSettings.subscribe((st, prev) => {
            if (st.settings.riderWeightKg !== prev.settings.riderWeightKg)
              void t.setUserConfig?.(applyUser());
            if (st.settings.trainerControl !== prev.settings.trainerControl) this.controller.reapply();
          }),
        );
        if (t.onCapsChange)
          cleanups.push(t.onCapsChange((caps) => useDevices.getState().setStatus(role, { caps })));
        if (t.onButton) cleanups.push(t.onButton((e) => this.buttons.emit(e)));
        cleanups.push(this.wireConnection(role, t));
        this.controller.attach(t);
        store.setStatus(role, {
          state: 'connected',
          kind: t.kind,
          caps: t.caps,
          name: t.name,
          experimental: !!t.experimental,
        });
        // Its own buttons are looked for once the connection stands.
        const buttons = setTimeout(() => {
          if (t.hasButtons) useDevices.getState().setStatus(role, { buttonPrefixes: ['wahoo'] });
        }, 2000);
        cleanups.push(() => clearTimeout(buttons));
        if (!t.connected) throw new Error(tr('devices.error.lost'));
      } else if (!isController(role)) {
        const s: Sensor = new SENSORS[role](device);
        this.sensors[role] = s;
        cleanups.push(s.onData((d) => (this.sensorData[role] = d)));
        cleanups.push(this.wireConnection(role, s));
        await s.connect();
        store.setStatus(role, { state: 'connected', kind: role, battery: s.batteryPct });
        setTimeout(() => useDevices.getState().setStatus(role, { battery: s.batteryPct }), 1500);
      } else {
        const c = await createController(device);
        this.controllers[role] = c;
        cleanups.push(c.onButton((e) => this.buttons.emit(e)));
        cleanups.push(this.wireConnection(role, c));
        await c.connect();
        store.setStatus(role, {
          state: 'connected',
          kind: c.variant,
          buttonPrefixes: c.prefixes,
          battery: c.batteryPct,
        });
        setTimeout(
          () => useDevices.getState().setStatus(role, { battery: c.batteryPct, kind: c.variant }),
          2000,
        );
      }
      remember(role as DeviceRole, device);
      this.ensureLiveTimer();
    } catch (err) {
      const msg = errorText(err);
      for (const c of cleanups.splice(0)) c();
      await this.detach(role, false);
      if (!HUB_ROLES.some((r) => this.instance(r)?.deviceId === device.id)) device.gatt?.disconnect();
      useDevices.getState().setStatus(role, { state: 'error', error: msg, name: device.name ?? '' });
      throw err;
    }
  }

  private wireConnection(
    role: HubRole,
    dev: {
      onConnectionChange(cb: (c: boolean) => void): () => void;
      connect(): Promise<void>;
      wasManualDisconnect?: boolean;
    },
  ): () => void {
    return dev.onConnectionChange((connected) => {
      const store = useDevices.getState();
      if (connected) {
        this.reconnectors[role]?.stop();
        delete this.reconnectors[role];
        store.setStatus(role, { state: 'connected', attempt: 0 });
        return;
      }
      if (dev.wasManualDisconnect) return;
      store.setStatus(role, { state: 'reconnecting', attempt: 0 });
      const r = new Reconnector(() => dev.connect(), {
        onAttempt: (attempt) => useDevices.getState().setStatus(role, { state: 'reconnecting', attempt }),
      });
      this.reconnectors[role]?.stop();
      this.reconnectors[role] = r;
      r.start();
    });
  }

  private instance(role: HubRole): AnyTrainer | Sensor | ConnectableController | null {
    if (role === 'trainer') return this.trainer;
    if (isController(role)) return this.controllers[role] ?? null;
    return this.sensors[role] ?? null;
  }

  async detach(role: HubRole, forgetDevice = true): Promise<void> {
    this.reconnectors[role]?.stop();
    delete this.reconnectors[role];
    for (const c of this.cleanups[role] ?? []) c();
    delete this.cleanups[role];
    const inst = this.instance(role);
    if (inst) {
      try {
        await inst.disconnect();
      } catch {
        /* ignore */
      }
      (inst as { dispose?: () => void }).dispose?.();
    }
    if (role === 'trainer') {
      this.trainer = null;
      this.controller.attach(null);
      this.trainerData = { t: 0 };
    } else if (isController(role)) {
      delete this.controllers[role];
    } else {
      delete this.sensors[role];
      delete this.sensorData[role];
    }
    if (forgetDevice) forget(role as DeviceRole);
    useDevices.getState().setStatus(role, { state: 'none' });
  }

  /** Manual one-click reconnect (when the link is lost and auto-reconnect gave up / is waiting). */
  async reconnectNow(role: HubRole): Promise<void> {
    const inst = this.instance(role);
    if (inst) {
      this.reconnectors[role]?.stop();
      delete this.reconnectors[role];
      useDevices.getState().setStatus(role, { state: 'connecting' });
      await inst.connect();
      return;
    }
    await this.autoReconnect(role);
  }

  /** Try to reconnect remembered devices without the chooser (simulator, or getDevices() when enabled). */
  async autoReconnect(role: HubRole): Promise<boolean> {
    const rem = getRemembered(role as DeviceRole);
    if (!rem) return false;
    let device: BleDevice | null;
    if (rem.simulated) {
      if (!SIM_MODE) return false;
      device = (findSimDevice(rem.id) as BleDevice | null) ?? null;
      if (!device) {
        try {
          device = getSimDevice(role) as BleDevice;
        } catch {
          device = null;
        }
      }
    } else {
      device = await findPermittedDevice(rem.id);
    }
    if (!device) return false;
    try {
      await this.attach(role, device);
      return true;
    } catch {
      return false;
    }
  }

  async autoReconnectAll(): Promise<void> {
    for (const role of HUB_ROLES) await this.autoReconnect(role);
  }

  private ensureLiveTimer(): void {
    if (this.liveTimer) return;
    this.liveTimer = setInterval(() => {
      useDevices.getState().setLive(this.live());
    }, 250);
  }
}

export const hub = new DeviceHub();
