import type { GattServer } from '@/ble/types';
import { getChar, getService, tryGetChar, writeChar } from '@/ble/gatt';
import { clamp } from '@/ble/bytes';
import { UUID } from '@/ble/uuids';
import type { AnyTrainer, SimParams, TrainerCaps } from '@/trainer/types';
import { BrandTrainer } from './brandTrainer';

/** Target power: `00`, watts uint16 LE (≤ 4000). */
export function encodeElitePower(watts: number): Uint8Array {
  const w = clamp(Math.round(watts), 0, 4000);
  return Uint8Array.of(0x00, w & 0xff, w >> 8);
}

/** Brake level: `01`, 0…200. */
export function encodeEliteLevel(fraction: number): Uint8Array {
  return Uint8Array.of(0x01, clamp(Math.round(fraction * 200), 0, 200));
}

/** Simulation: `02`, grade (0.01 %, +200 %), crr (5·10⁻⁵), wind coefficient (0.01), wind (km/h +127), draft (%). */
export function encodeEliteSim(p: SimParams): Uint8Array {
  const g = clamp(Math.round((p.gradePct + 200) * 100), 0, 40000);
  return Uint8Array.of(
    0x02,
    g & 0xff,
    g >> 8,
    clamp(Math.round(p.crr / 0.00005), 0, 255),
    clamp(Math.round(p.cwKgPerM / 0.01), 0, 255),
    clamp(Math.round(p.windMps * 3.6) + 127, 0, 255),
    100,
  );
}

const INIT_SECOND_STEP_MS = 2000;

/** Elite interactive trainers from before FTMS (Kura/Drivo first firmware, Qubo Digital Smart B+, Real E-Motion…). */
export class EliteTrainer extends BrandTrainer implements AnyTrainer {
  readonly kind = 'elite' as const;
  override caps: TrainerCaps = { erg: true, sim: true, level: true };
  private initTimer: ReturnType<typeof setTimeout> | null = null;

  protected async setup(server: GattServer): Promise<void> {
    const svc = await getService(server, UUID.ELITE);
    const control = await getChar(svc, UUID.ELITE_CONTROL);
    this.openControl(control);
    if (/\bDR/i.test(this.name)) {
      this.caps = { erg: true, sim: false, level: true };
      return;
    }
    await writeChar(control, Uint8Array.of(0x01, 0xad));
    const second = await tryGetChar(svc, UUID.ELITE_CONTROL2);
    if (second) {
      this.initTimer = setTimeout(
        () => void writeChar(second, Uint8Array.of(0x45, 0x0a)).catch(() => undefined),
        INIT_SECOND_STEP_MS,
      );
    }
  }

  protected override onTransportLost(): void {
    if (this.initTimer) clearTimeout(this.initTimer);
    this.initTimer = null;
    super.onTransportLost();
  }

  setErg(watts: number): Promise<void> {
    return this.send('target', encodeElitePower(watts));
  }
  setSim(p: SimParams): Promise<void> {
    return this.send('target', encodeEliteSim(p));
  }
  setLevel(fraction: number): Promise<void> {
    return this.send('target', encodeEliteLevel(fraction));
  }
}
