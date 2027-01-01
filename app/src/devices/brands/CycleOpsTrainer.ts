import type { GattServer } from '@/ble/types';
import { getChar, getService, subscribe } from '@/ble/gatt';
import { clamp } from '@/ble/bytes';
import { UUID } from '@/ble/uuids';
import type { AnyTrainer, TrainerCaps } from '@/trainer/types';
import { BrandTrainer } from './brandTrainer';

/** Set control mode (command 0x1000): mode 1 = target power. 10 bytes, parameters int16 LE. */
export function encodeCycleOpsPower(watts: number): Uint8Array {
  const w = clamp(Math.round(watts), 0, 2000);
  return Uint8Array.of(0x00, 0x10, 0x01, w & 0xff, w >> 8, 0, 0, 0, 0, 0);
}

/** These trainers need about 3 s between targets. */
const MIN_INTERVAL_MS = 3000;

/**
 * CycleOps / Saris trainers from before FTMS (Hammer, Magnus, M2 first firmware, Phantom 3/5). Slope mode is
 * reported not to work, so the controller drives hills through the target power.
 */
export class CycleOpsTrainer extends BrandTrainer implements AnyTrainer {
  readonly kind = 'cycleops' as const;
  override caps: TrainerCaps = { erg: true, sim: false };

  protected async setup(server: GattServer): Promise<void> {
    const control = await getChar(await getService(server, UUID.CYCLEOPS), UUID.CYCLEOPS_CONTROL);
    this.openControl(control);
    try {
      this.unsubs.push(await subscribe(control, (dv) => this.log('rx', dv)));
    } catch {
      /* status messages are optional */
    }
  }

  setErg(watts: number): Promise<void> {
    return this.send('target', encodeCycleOpsPower(watts), MIN_INTERVAL_MS);
  }
  async setSim(): Promise<void> {}
}
