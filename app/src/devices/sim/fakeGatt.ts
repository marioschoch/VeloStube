/**
 * In-memory GATT server implementing the structural Web Bluetooth subset in `ble/types.ts`.
 * Simulator devices are built from these, so protocol code runs unchanged against them.
 */
import type { BleDevice, CharProps, GattCharacteristic, GattServer, GattService } from '@/ble/types';
import { asBytes } from '@/ble/bytes';
import { uuid128 } from '@/ble/uuids';

function notFound(what: string): Error {
  const e = new Error(`${what} not found`);
  e.name = 'NotFoundError';
  return e;
}

function networkError(): Error {
  const e = new Error('GATT Server is disconnected.');
  e.name = 'NetworkError';
  return e;
}

export interface FakeCharOptions {
  props: Partial<CharProps>;
  onRead?: () => Uint8Array;
  onWrite?: (bytes: Uint8Array, withResponse: boolean) => void | Promise<void>;
}

export class FakeCharacteristic extends EventTarget implements GattCharacteristic {
  readonly uuid: string;
  readonly properties: CharProps;
  value: DataView | null = null;
  notifying = false;
  readonly service: { uuid: string; device: FakeDevice };

  constructor(
    uuid: string | number,
    private readonly owner: FakeDevice,
    service: { uuid: string; device: FakeDevice },
    private readonly opts: FakeCharOptions,
  ) {
    super();
    this.uuid = uuid128(uuid);
    this.service = service;
    this.properties = {
      read: false,
      write: false,
      writeWithoutResponse: false,
      notify: false,
      indicate: false,
      ...opts.props,
    };
  }

  async readValue(): Promise<DataView> {
    this.assertConnected();
    await this.owner.exclusive();
    if (!this.properties.read) throw new Error('Read not permitted');
    const bytes = this.opts.onRead
      ? this.opts.onRead()
      : asBytes(this.value ?? new DataView(new ArrayBuffer(0)));
    const copy = new Uint8Array(bytes);
    this.value = new DataView(copy.buffer);
    return this.value;
  }

  async writeValueWithResponse(value: BufferSource): Promise<void> {
    await this.write(value, true);
  }

  async writeValueWithoutResponse(value: BufferSource): Promise<void> {
    await this.write(value, false);
  }

  /** @deprecated Web Bluetooth legacy alias. */
  async writeValue(value: BufferSource): Promise<void> {
    await this.write(value, true);
  }

  private async write(value: BufferSource, withResponse: boolean): Promise<void> {
    this.assertConnected();
    await this.owner.exclusive();
    if (!this.properties.write && !this.properties.writeWithoutResponse)
      throw new Error('Write not permitted');
    const bytes = new Uint8Array(asBytes(value));
    this.owner.recordWrite(this.uuid, bytes);
    await Promise.resolve();
    await this.opts.onWrite?.(bytes, withResponse);
  }

  async startNotifications(): Promise<this> {
    this.assertConnected();
    await this.owner.exclusive();
    if (!this.properties.notify && !this.properties.indicate) throw new Error('Notify not permitted');
    this.notifying = true;
    return this;
  }

  async stopNotifications(): Promise<this> {
    this.notifying = false;
    return this;
  }

  /** Push a notification / indication to subscribers. */
  push(bytes: Uint8Array | number[]): void {
    if (!this.notifying || !this.owner.gatt.connected) return;
    const copy = new Uint8Array(bytes);
    this.value = new DataView(copy.buffer);
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }

  private assertConnected(): void {
    if (!this.owner.gatt.connected) throw networkError();
  }
}

export class FakeService implements GattService {
  readonly uuid: string;
  readonly chars: FakeCharacteristic[] = [];

  constructor(
    uuid: string | number,
    private readonly owner: FakeDevice,
  ) {
    this.uuid = uuid128(uuid);
  }

  get device(): FakeDevice {
    return this.owner;
  }

  addChar(uuid: string | number, opts: FakeCharOptions): FakeCharacteristic {
    const c = new FakeCharacteristic(uuid, this.owner, this, opts);
    this.chars.push(c);
    return c;
  }

  async getCharacteristic(uuid: BluetoothCharacteristicUUID): Promise<FakeCharacteristic> {
    if (!this.owner.gatt.connected) throw networkError();
    const id = uuid128(uuid as string | number);
    const c = this.chars.find((x) => x.uuid === id);
    if (!c) throw notFound(`Characteristic ${id}`);
    return c;
  }

  async getCharacteristics(uuid?: BluetoothCharacteristicUUID): Promise<FakeCharacteristic[]> {
    if (!this.owner.gatt.connected) throw networkError();
    if (uuid === undefined) return [...this.chars];
    const id = uuid128(uuid as string | number);
    return this.chars.filter((x) => x.uuid === id);
  }
}

export class FakeGattServer implements GattServer {
  connected = false;
  constructor(private readonly owner: FakeDevice) {}

  get device(): FakeDevice {
    return this.owner;
  }

  async connect(): Promise<this> {
    await new Promise((r) => setTimeout(r, this.owner.connectDelayMs));
    if (this.owner.failConnects > 0 || Date.now() < this.owner.unavailableUntil) {
      if (this.owner.failConnects > 0) this.owner.failConnects--;
      const e = new Error('Connection failed for unknown reason.');
      e.name = 'NetworkError';
      throw e;
    }
    this.connected = true;
    this.owner.onConnect?.();
    return this;
  }

  disconnect(): void {
    if (!this.connected) return;
    this.connected = false;
    for (const s of this.owner.services) for (const c of s.chars) c.notifying = false;
    this.owner.onDisconnect?.();
    this.owner.dispatchEvent(new Event('gattserverdisconnected'));
  }

  async getPrimaryService(uuid: BluetoothServiceUUID): Promise<FakeService> {
    if (!this.connected) throw networkError();
    const id = uuid128(uuid as string | number);
    const s = this.owner.services.find((x) => x.uuid === id);
    if (!s) throw notFound(`Service ${id}`);
    return s;
  }

  async getPrimaryServices(uuid?: BluetoothServiceUUID): Promise<FakeService[]> {
    if (!this.connected) throw networkError();
    if (uuid === undefined) return [...this.owner.services];
    const id = uuid128(uuid as string | number);
    return this.owner.services.filter((x) => x.uuid === id);
  }
}

export interface WriteRecord {
  t: number;
  uuid: string;
  bytes: Uint8Array;
}

export class FakeDevice extends EventTarget implements BleDevice {
  readonly simulated = true;
  readonly gatt: FakeGattServer;
  readonly services: FakeService[] = [];
  readonly writes: WriteRecord[] = [];
  connectDelayMs = 5;
  /** connect() fails until this timestamp (simulated outage). */
  unavailableUntil = 0;
  /** The next n connect() calls fail (flaky first connection after the chooser). */
  failConnects = 0;
  /** > 0: GATT operations take this long and overlapping ones are rejected, as in Chrome. */
  strictOpMs = 0;
  private opRunning = false;
  onConnect?: () => void;
  onDisconnect?: () => void;

  constructor(
    readonly id: string,
    readonly name: string,
  ) {
    super();
    this.gatt = new FakeGattServer(this);
  }

  addService(uuid: string | number): FakeService {
    const s = new FakeService(uuid, this);
    this.services.push(s);
    return s;
  }

  /** Take the device's only GATT slot for `strictOpMs`; throws like Chrome when it is taken. */
  async exclusive(): Promise<void> {
    if (this.strictOpMs <= 0) return;
    if (this.opRunning) {
      const e = new Error('GATT operation already in progress.');
      e.name = 'NetworkError';
      throw e;
    }
    this.opRunning = true;
    await new Promise((r) => setTimeout(r, this.strictOpMs));
    this.opRunning = false;
  }

  recordWrite(uuid: string, bytes: Uint8Array): void {
    this.writes.push({ t: Date.now(), uuid, bytes });
    if (this.writes.length > 500) this.writes.splice(0, this.writes.length - 500);
  }

  /** Simulate a dropped link; reconnects fail for `outageMs`. */
  simulateDisconnect(outageMs = 0): void {
    this.unavailableUntil = Date.now() + outageMs;
    this.gatt.disconnect();
  }
}
