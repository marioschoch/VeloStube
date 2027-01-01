import { tr } from '@/ui/i18n';
import type { BleDevice, GattServer } from '@/ble/types';
import { connectGatt, type Unsubscribe } from '@/ble/gatt';
import {
  Emitter,
  type SimParams,
  type TrainerCaps,
  type TrainerData,
  type TrainerKind,
} from '@/trainer/types';
import { readBattery } from './battery';
import { asBytes, toHex } from '@/ble/bytes';
import { subscribeCyclingSensors } from './cps/sideSensors';
import { subscribeWahooShifters } from './wahoo/shifters';
import type { ButtonEvent } from './click/types';

/** Shared plumbing for BLE devices: connection state, data/log emitters, disconnect handling. */
export abstract class BleDeviceBase {
  batteryPct: number | null = null;

  protected readonly dataEmitter = new Emitter<TrainerData>();
  protected readonly connEmitter = new Emitter<boolean>();
  protected readonly logEmitter = new Emitter<string>();
  protected unsubs: Unsubscribe[] = [];
  protected server: GattServer | null = null;
  protected last: TrainerData = { t: 0 };
  private isConnected = false;
  private manualDisconnect = false;
  private everConnected = false;

  constructor(protected readonly device: BleDevice) {
    device.addEventListener('gattserverdisconnected', this.handleDisconnected);
  }

  get name(): string {
    return this.device.name ?? tr('devices.unnamed');
  }

  get deviceId(): string {
    return this.device.id;
  }

  get connected(): boolean {
    return this.isConnected;
  }

  onData(cb: (d: TrainerData) => void): () => void {
    return this.dataEmitter.on(cb);
  }

  onConnectionChange(cb: (connected: boolean) => void): () => void {
    return this.connEmitter.on(cb);
  }

  onLog(cb: (line: string) => void): () => void {
    return this.logEmitter.on(cb);
  }

  async connect(): Promise<void> {
    this.manualDisconnect = false;
    // Later attempts come from the reconnector, which has its own pauses.
    this.server = await connectGatt(this.device, this.everConnected ? 1 : 3);
    this.cleanupSubscriptions();
    this.last = { t: 0 };
    await this.setup(this.server);
    this.isConnected = true;
    this.everConnected = true;
    this.connEmitter.emit(true);
    void this.afterConnect(this.server);
    void readBattery(this.server).then((b) => {
      if (b !== null) this.batteryPct = b;
    });
  }

  async disconnect(): Promise<void> {
    this.manualDisconnect = true;
    this.cleanupSubscriptions();
    this.onTransportLost();
    try {
      this.device.gatt?.disconnect();
    } catch {
      /* ignore */
    }
    if (this.isConnected) {
      this.isConnected = false;
      this.connEmitter.emit(false);
    }
  }

  /** Drop this driver but keep the link, so that another one can take over the device. */
  abandon(): void {
    this.cleanupSubscriptions();
    this.onTransportLost();
    this.dispose();
  }

  /** Remove the disconnect listener when the trainer object is discarded. */
  dispose(): void {
    this.device.removeEventListener('gattserverdisconnected', this.handleDisconnected);
  }

  get wasManualDisconnect(): boolean {
    return this.manualDisconnect;
  }

  /** Discover characteristics, subscribe and initialise control. */
  protected abstract setup(server: GattServer): Promise<void>;

  /** Optional extras once the device works. Failures here don't matter. */
  protected async afterConnect(_server: GattServer): Promise<void> {}

  /** Called when the transport goes away (clear queues, timers). */
  protected abstract onTransportLost(): void;

  protected emitData(patch: Partial<TrainerData>): void {
    this.last = { ...this.last, ...patch, t: Date.now() };
    this.dataEmitter.emit(this.last);
  }

  protected log(dir: 'tx' | 'rx' | '--', bytes: Uint8Array | DataView | null, note = ''): void {
    if (this.logEmitter.size === 0) return;
    const hex = bytes ? toHex(bytes) : '';
    this.logEmitter.emit(`${new Date().toISOString().slice(11, 23)} ${dir} ${hex}${note ? `  ${note}` : ''}`);
  }

  private cleanupSubscriptions(): void {
    for (const u of this.unsubs) u();
    this.unsubs = [];
  }

  private readonly handleDisconnected = () => {
    this.onTransportLost();
    this.unsubs = [];
    if (this.isConnected) {
      this.isConnected = false;
      this.connEmitter.emit(false);
    }
  };
}

/** A value from the trainer's own protocol wins over its standard sensor services for this long. */
const NATIVE_FRESH_MS = 3000;
type SideKey = 'powerW' | 'cadenceRpm' | 'speedKmh';
const SIDE_KEYS: SideKey[] = ['powerW', 'cadenceRpm', 'speedKmh'];

/** Base for trainers. */
export abstract class BleTrainerBase extends BleDeviceBase {
  abstract readonly kind: TrainerKind;
  readonly experimental: boolean = false;
  caps: TrainerCaps = { erg: true, sim: true };
  /** False when the driver reads the Cycling Power service itself. */
  protected readonly sidePower: boolean = true;
  private readonly capsEmitter = new Emitter<TrainerCaps>();
  private readonly buttonEmitter = new Emitter<ButtonEvent>();
  private readonly refused = new Set<'erg' | 'sim' | 'level'>();
  private nativeAt: Partial<Record<SideKey, number>> = {};
  hasButtons = false;
  private sideActive: Partial<Record<SideKey, boolean>> = {};

  abstract setErg(watts: number): Promise<void>;
  abstract setSim(p: SimParams): Promise<void>;

  onCapsChange(cb: (caps: TrainerCaps) => void): () => void {
    return this.capsEmitter.on(cb);
  }

  onButton(cb: (e: ButtonEvent) => void): () => void {
    return this.buttonEmitter.on(cb);
  }

  /** The trainer refuses a kind of command for good: stop using it, the controller picks another way. */
  protected dropCap(key: 'erg' | 'sim' | 'level'): void {
    this.refused.add(key);
    if (!this.caps[key]) return;
    this.caps = { ...this.caps, [key]: false };
    this.log('--', null, `${key} not supported by this trainer`);
    this.capsEmitter.emit(this.caps);
  }

  /** Advertised capabilities minus what this trainer has refused before (kept across reconnects). */
  protected withoutRefused(caps: TrainerCaps): TrainerCaps {
    const c = { ...caps };
    for (const k of this.refused) c[k] = false;
    return c;
  }

  /** Values from the trainer's own protocol. */
  protected override emitData(patch: Partial<TrainerData>): void {
    const now = Date.now();
    const p = { ...patch };
    for (const k of SIDE_KEYS) {
      const v = p[k];
      if (v === undefined) continue;
      if (v > 0) {
        this.nativeAt[k] = now;
        this.sideActive[k] = false;
      } else if (this.sideActive[k]) delete p[k]; // always-zero field: the sensor service knows better
    }
    super.emitData(p);
  }

  /** Values from the standard power / cadence services: used for what the protocol above does not deliver. */
  private onSideData(patch: Partial<Record<SideKey, number>>): void {
    const now = Date.now();
    const use: Partial<TrainerData> = {};
    for (const k of SIDE_KEYS) {
      const v = patch[k];
      if (v === undefined) continue;
      if (now - (this.nativeAt[k] ?? 0) <= NATIVE_FRESH_MS) continue;
      if (!this.sideActive[k] && v > 0) {
        this.sideActive[k] = true;
        this.log('--', null, `${k} from the standard sensor service`);
      }
      if (this.sideActive[k]) use[k] = v;
    }
    if (Object.keys(use).length > 0) super.emitData(use);
  }

  protected override async afterConnect(server: GattServer): Promise<void> {
    // Give the trainer's own protocol a head start before its sensor services may fill gaps.
    const now = Date.now();
    this.nativeAt = { powerW: now, cadenceRpm: now, speedKmh: now };
    this.sideActive = {};
    const add = (u: Unsubscribe | null) => {
      if (!u) return;
      if (this.connected) this.unsubs.push(u);
      else u();
    };
    try {
      for (const u of await subscribeCyclingSensors(server, { power: this.sidePower }, (d) =>
        this.onSideData(d),
      ))
        add(u);
      const shifters = await subscribeWahooShifters(server, (e, raw) => {
        this.log('rx', asBytes(raw), 'buttons');
        this.buttonEmitter.emit(e);
      });
      this.hasButtons = !!shifters;
      add(shifters);
    } catch {
      /* optional */
    }
  }
}
