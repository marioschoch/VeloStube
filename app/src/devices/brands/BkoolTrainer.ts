import type { GattServer } from '@/ble/types';
import { getChar, getService, writeChar } from '@/ble/gatt';
import { UUID } from '@/ble/uuids';
import type { AnyTrainer, SimParams, TrainerCaps } from '@/trainer/types';
import {
  encodeBasicResistance,
  encodeTargetPower,
  encodeTrackResistance,
  encodeUserConfig,
  encodeWindResistance,
} from '../fec/protocol';
import { BrandTrainer } from './brandTrainer';

/** Bkool takes bare FE-C pages (no ANT frame) with 0x25 as the second byte of every control page. */
export function bkoolPage(page: Uint8Array): Uint8Array {
  const p = page.slice();
  p[1] = 0x25;
  return p;
}

/** User configuration keeps its FE-C layout; the gear ratio byte is set as the Bkool app does. */
export function bkoolUserConfig(riderKg: number, bikeKg: number, wheelDiameterM: number): Uint8Array {
  const p = encodeUserConfig(riderKg, bikeKg, wheelDiameterM);
  p[4] = p[4]! & 0xf0;
  p[7] = 0x21;
  return p;
}

/** Bkool Smart Pro, Smart Pro 2, Smart Go, Smart Bike. */
export class BkoolTrainer extends BrandTrainer implements AnyTrainer {
  readonly kind = 'bkool' as const;
  override caps: TrainerCaps = { erg: true, sim: true, level: true };
  private user = { riderKg: 75, bikeKg: 9, wheelCircumferenceM: 2.105 };

  protected async setup(server: GattServer): Promise<void> {
    const control = await getChar(await getService(server, UUID.BKOOL), UUID.BKOOL_CONTROL);
    const u = this.user;
    for (const p of [
      bkoolPage(encodeBasicResistance(0)),
      bkoolPage(encodeWindResistance(0.3, 0, 0)),
      bkoolPage(encodeTrackResistance(0, 0.004)),
      bkoolUserConfig(u.riderKg, u.bikeKg, u.wheelCircumferenceM / Math.PI),
    ])
      await writeChar(control, p);
    this.openControl(control);
  }

  async setUserConfig(cfg: { riderKg: number; bikeKg: number; wheelCircumferenceM: number }): Promise<void> {
    this.user = cfg;
    await this.send('user', bkoolUserConfig(cfg.riderKg, cfg.bikeKg, cfg.wheelCircumferenceM / Math.PI));
  }

  setErg(watts: number): Promise<void> {
    return this.send('target', bkoolPage(encodeTargetPower(watts)));
  }
  setSim(p: SimParams): Promise<void> {
    return this.send('target', bkoolPage(encodeTrackResistance(p.gradePct, p.crr)));
  }
  setLevel(fraction: number): Promise<void> {
    return this.send('target', bkoolPage(encodeBasicResistance(fraction)));
  }
}
