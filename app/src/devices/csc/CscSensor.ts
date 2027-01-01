import type { GattServer } from '@/ble/types';
import { BleDeviceBase } from '../bleTrainerBase';
import { subscribeCyclingSensors } from '../cps/sideSensors';

/** Speed and/or cadence sensor (Cycling Speed and Cadence service). */
export class CscSensor extends BleDeviceBase {
  protected async setup(server: GattServer): Promise<void> {
    this.unsubs.push(...(await subscribeCyclingSensors(server, { power: false }, (d) => this.emitData(d))));
    if (this.unsubs.length === 0) throw new Error('no-csc');
  }

  protected onTransportLost(): void {}
}
