import type { GattServer } from '@/ble/types';
import { getChar, subscribe, tryGetService } from '@/ble/gatt';
import { UUID } from '@/ble/uuids';
import type { AnyTrainer, TrainerCaps } from '@/trainer/types';
import { BleTrainerBase } from '../bleTrainerBase';
import { subscribeCyclingSensors } from '../cps/sideSensors';
import { parseIndoorBikeData } from '../ftms/protocol';

/**
 * A trainer or bike whose brake can't be controlled over Bluetooth (e.g. Tacx Satori, Schwinn IC4, or any trainer
 * that only offers standard sensors). Power, cadence and speed still drive the ride.
 */
export class ReadOnlyTrainer extends BleTrainerBase implements AnyTrainer {
  readonly kind = 'readonly' as const;
  override caps: TrainerCaps = { erg: false, sim: false, level: false };

  protected async setup(server: GattServer): Promise<void> {
    const ftms = await tryGetService(server, UUID.FTMS);
    if (ftms) {
      try {
        const ibd = await getChar(ftms, UUID.FTMS_INDOOR_BIKE_DATA);
        this.unsubs.push(
          await subscribe(ibd, (dv) => {
            const d = parseIndoorBikeData(dv);
            this.emitData({
              ...(d.speedKmh !== undefined ? { speedKmh: d.speedKmh } : {}),
              ...(d.powerW !== undefined ? { powerW: Math.max(0, d.powerW) } : {}),
              ...(d.cadenceRpm !== undefined ? { cadenceRpm: d.cadenceRpm } : {}),
            });
          }),
        );
        return; // the base class adds the standard sensor services for what is missing
      } catch {
        /* no bike data */
      }
    }
    this.sensorsOnly = true;
    this.unsubs.push(...(await subscribeCyclingSensors(server, {}, (d) => this.emitData(d))));
    if (this.unsubs.length === 0) throw new Error('no-trainer');
  }

  private sensorsOnly = false;

  protected override async afterConnect(server: GattServer): Promise<void> {
    if (!this.sensorsOnly) await super.afterConnect(server);
  }

  protected onTransportLost(): void {}

  async setErg(): Promise<void> {}
  async setSim(): Promise<void> {}
}
