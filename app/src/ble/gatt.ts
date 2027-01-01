import type { BleDevice, GattCharacteristic, GattServer, GattService } from './types';
import { runGatt } from './gattQueue';
import { uuid128 } from './uuids';

export type Unsubscribe = () => void;

const ownerOf = (char: GattCharacteristic): object => char.service?.device ?? char.service ?? char;

/** Subscribe to notifications/indications. Returns an unsubscribe function. */
export async function subscribe(
  char: GattCharacteristic,
  onValue: (dv: DataView) => void,
): Promise<Unsubscribe> {
  const handler = (ev: Event) => {
    const target = ev.target as GattCharacteristic | null;
    const v = target?.value ?? char.value;
    if (v) onValue(v);
  };
  char.addEventListener('characteristicvaluechanged', handler);
  try {
    await runGatt(ownerOf(char), () => char.startNotifications());
  } catch (err) {
    char.removeEventListener('characteristicvaluechanged', handler);
    throw err;
  }
  return () => {
    char.removeEventListener('characteristicvaluechanged', handler);
    runGatt(ownerOf(char), () => char.stopNotifications()).catch(() => undefined);
  };
}

export async function tryGetService(
  getter: Pick<GattServer, 'getPrimaryService' | 'device'>,
  uuid: string | number,
): Promise<GattService | null> {
  try {
    return await runGatt(getter.device ?? getter, () => getter.getPrimaryService(uuid128(uuid)));
  } catch {
    return null;
  }
}

export async function tryGetChar(
  service: GattService,
  uuid: string | number,
): Promise<GattCharacteristic | null> {
  try {
    return await runGatt(service.device ?? service, () => service.getCharacteristic(uuid128(uuid)));
  } catch {
    return null;
  }
}

export function readChar(char: GattCharacteristic): Promise<DataView> {
  return runGatt(ownerOf(char), () => char.readValue());
}

/** Read a value that may be missing or protected. */
export async function tryRead(service: GattService, uuid: string | number): Promise<DataView | null> {
  const ch = await tryGetChar(service, uuid);
  if (!ch) return null;
  try {
    return await readChar(ch);
  } catch {
    return null;
  }
}

/**
 * Write with the kind of write the characteristic offers. Implementations without the newer methods
 * (`writeValueWithResponse` / `…WithoutResponse`) get the old `writeValue`.
 */
export async function writeChar(
  char: GattCharacteristic,
  bytes: Uint8Array,
  withResponse = true,
): Promise<void> {
  const copy = new Uint8Array(bytes); // own ArrayBuffer (not shared/offset)
  const p = char.properties;
  const wantResponse = (withResponse && p.write) || !p.writeWithoutResponse;
  await runGatt(ownerOf(char), () => {
    const fn =
      (wantResponse ? char.writeValueWithResponse : char.writeValueWithoutResponse) ?? char.writeValue;
    if (typeof fn !== 'function') throw new Error('Write is not supported by this browser');
    return fn.call(char, copy);
  });
}

/** `gatt.connect()` can hang for a device that is asleep or connected to another app. */
export const CONNECT_TIMEOUT_MS = 20_000;

function connectOnce(gatt: GattServer): Promise<GattServer> {
  return new Promise<GattServer>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        gatt.disconnect(); // cancels the pending attempt
      } catch {
        /* ignore */
      }
      reject(new Error('connect-timeout'));
    }, CONNECT_TIMEOUT_MS);
    gatt.connect().then(
      (s) => {
        clearTimeout(timer);
        resolve(s);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/** Connect, retrying: the first attempt right after the chooser fails often, above all on Windows and Android. */
export async function connectGatt(device: BleDevice, attempts = 1): Promise<GattServer> {
  const gatt = device.gatt;
  if (!gatt) throw new Error('Device has no GATT server');
  for (let i = 1; ; i++) {
    if (gatt.connected) return gatt;
    try {
      return await connectOnce(gatt);
    } catch (err) {
      if (i >= attempts || (err instanceof Error && err.message === 'connect-timeout')) throw err;
      await new Promise((r) => setTimeout(r, 300 * i));
    }
  }
}

/** Like `tryGetService`, but missing services throw. */
export function getService(server: GattServer, uuid: string | number): Promise<GattService> {
  return runGatt(server.device ?? server, () => server.getPrimaryService(uuid128(uuid)));
}

/** Like `tryGetChar`, but missing characteristics throw. */
export function getChar(service: GattService, uuid: string | number): Promise<GattCharacteristic> {
  return runGatt(service.device ?? service, () => service.getCharacteristic(uuid128(uuid)));
}
