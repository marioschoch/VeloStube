import type { BleDevice } from '@/ble/types';
import { connectGatt, tryGetChar, tryGetService } from '@/ble/gatt';
import { UUID } from '@/ble/uuids';
import { getSettings } from '@/store/settings';
import type { ConnectableController } from '../click/types';
import { ZwiftClick } from '../click/ZwiftClick';
import { BleController } from './BleController';
import { CONTROLLER_PROFILES } from './profiles';

/** Connect to a shifter/controller and find out which kind it is. */
export async function createController(device: BleDevice): Promise<ConnectableController> {
  const server = await connectGatt(device, 3);
  const zwift = () => new ZwiftClick(device, { encrypted: getSettings().clickEncryptedHandshake });
  if ((await tryGetService(server, UUID.ZWIFT)) || (await tryGetService(server, UUID.ZWIFT_RIDE)))
    return zwift();
  for (const p of CONTROLLER_PROFILES) {
    const svc = await tryGetService(server, p.service);
    if (!svc) continue;
    for (const c of p.chars) if (await tryGetChar(svc, c)) return new BleController(device, p);
  }
  throw new Error('no-controller');
}
