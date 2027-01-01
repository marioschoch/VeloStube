import type { GattCharacteristic } from '@/ble/types';
import { writeChar } from '@/ble/gatt';
import { WriteQueue } from '@/ble/writeQueue';
import type { TrainerData } from '@/trainer/types';
import { BleTrainerBase } from '../bleTrainerBase';

/**
 * Base for trainers with a protocol of their own (PROTOCOLS.md §11). They don't confirm commands, so writes are
 * only paced. Power and cadence come from the standard sensor services unless the driver reads them itself.
 */
export abstract class BrandTrainer extends BleTrainerBase {
  override readonly experimental = true;
  protected queue: WriteQueue | null = null;

  protected openControl(char: GattCharacteristic): void {
    this.queue = new WriteQueue({
      awaitResponse: false,
      send: async (bytes) => {
        this.log('tx', bytes);
        await writeChar(char, bytes, true);
      },
      onLog: (m) => this.log('--', null, m),
    });
  }

  protected async send(key: string, bytes: Uint8Array, minIntervalMs = 500): Promise<void> {
    await this.queue?.enqueue(key, bytes, { minIntervalMs });
  }

  protected onTransportLost(): void {
    this.queue?.clear();
    this.queue = null;
  }

  protected data(patch: Partial<TrainerData>): void {
    this.emitData(patch);
  }
}
