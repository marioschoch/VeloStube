/**
 * Structural subset of the Web Bluetooth GATT API.
 * Real `BluetoothDevice` objects satisfy these interfaces, and so do the simulator's fake devices
 * (`devices/sim/fakeGatt.ts`) — which lets the simulator exercise the exact same protocol code.
 */

export interface CharProps {
  read: boolean;
  write: boolean;
  writeWithoutResponse: boolean;
  notify: boolean;
  indicate: boolean;
}

export interface GattCharacteristic extends EventTarget {
  readonly uuid: string;
  readonly properties: CharProps;
  readonly value?: DataView | null;
  readonly service?: { uuid: string; readonly device?: object };
  readValue(): Promise<DataView>;
  /** Missing in some iPhone/iPad implementations; `writeChar` falls back to `writeValue`. */
  writeValueWithResponse?(value: BufferSource): Promise<void>;
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
  /** Old name of the two methods above. */
  writeValue?(value: BufferSource): Promise<void>;
  startNotifications(): Promise<unknown>;
  stopNotifications(): Promise<unknown>;
}

export interface GattService {
  readonly uuid: string;
  readonly device?: object;
  getCharacteristic(uuid: BluetoothCharacteristicUUID): Promise<GattCharacteristic>;
  getCharacteristics(uuid?: BluetoothCharacteristicUUID): Promise<GattCharacteristic[]>;
}

export interface GattServer {
  readonly connected: boolean;
  readonly device?: object;
  connect(): Promise<GattServer>;
  disconnect(): void;
  getPrimaryService(uuid: BluetoothServiceUUID): Promise<GattService>;
  getPrimaryServices(uuid?: BluetoothServiceUUID): Promise<GattService[]>;
}

export interface BleDevice extends EventTarget {
  readonly id: string;
  readonly name?: string | undefined;
  readonly gatt?: GattServer | undefined;
  /** True for simulator devices. */
  readonly simulated?: boolean;
}

export type DeviceRole = 'trainer' | 'hr' | 'power' | 'cadence' | 'speed' | 'click' | 'click2' | 'debug';
