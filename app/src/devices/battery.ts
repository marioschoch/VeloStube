import type { GattServer } from '@/ble/types';
import { tryGetService, tryRead } from '@/ble/gatt';
import { UUID } from '@/ble/uuids';

/** Battery Service level (0x180F / 0x2A19), or null if unavailable. */
export async function readBattery(server: GattServer): Promise<number | null> {
  const svc = await tryGetService(server, UUID.BAS);
  if (!svc) return null;
  const dv = await tryRead(svc, UUID.BATTERY_LEVEL);
  return dv && dv.byteLength > 0 ? dv.getUint8(0) : null;
}
