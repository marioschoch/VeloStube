import type { GattServer } from '@/ble/types';
import { getChar, getService, subscribe, tryGetChar, writeChar } from '@/ble/gatt';
import { asBytes, clamp } from '@/ble/bytes';
import { UUID } from '@/ble/uuids';
import type { AnyTrainer, TrainerCaps } from '@/trainer/types';
import { BrandTrainer } from './brandTrainer';

/** Frame: F0, command, length, payload, sum of all bytes before. */
export function echelonFrame(command: number, payload: number[] = []): Uint8Array {
  const body = [0xf0, command, payload.length, ...payload];
  return Uint8Array.from([...body, body.reduce((a, b) => a + b, 0) & 0xff]);
}

const LEVELS = 32;

/**
 * The bike doesn't measure power. Fit published for the Connect Sport: exponential in cadence and level.
 * A rough estimate (±15 %), good enough to drive the ride.
 */
export function echelonPower(level: number, cadenceRpm: number): number {
  if (cadenceRpm < 10) return 0;
  const k = cadenceRpm < 90 ? 0.095 : 0.088;
  return Math.min(1500, 3.59 * Math.exp(0.0217 * cadenceRpm) * Math.exp(k * level));
}

/** Echelon Connect bikes. Newer firmware is locked to Echelon's own app and will send no data. */
export class EchelonBike extends BrandTrainer implements AnyTrainer {
  readonly kind = 'echelon' as const;
  override caps: TrainerCaps = { erg: false, sim: false, level: true };
  private level = 1;
  private poll: ReturnType<typeof setInterval> | null = null;
  private pollCount = 0;

  protected async setup(server: GattServer): Promise<void> {
    const svc = await getService(server, UUID.ECHELON);
    const write = await getChar(svc, UUID.ECHELON_WRITE);
    for (const id of [UUID.ECHELON_NOTIFY1, UUID.ECHELON_NOTIFY2]) {
      const ch = await tryGetChar(svc, id);
      if (ch) this.unsubs.push(await subscribe(ch, (dv) => this.onFrame(asBytes(dv))));
    }
    const hello = echelonFrame(0xa1);
    for (const f of [hello, hello, hello, hello, echelonFrame(0xa3), hello, echelonFrame(0xb0, [1])])
      await writeChar(write, f);
    this.openControl(write);
    this.poll = setInterval(() => {
      this.pollCount = (this.pollCount + 1) & 0xff;
      void this.send('poll', echelonFrame(0xa0, [this.pollCount]), 0);
    }, 2000);
  }

  protected override onTransportLost(): void {
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
    super.onTransportLost();
  }

  private onFrame(b: Uint8Array): void {
    if (b[0] !== 0xf0) return;
    if (b[1] === 0xd2 && b.length === 5) this.level = b[3]!;
    else if (b[1] === 0xd1 && b.length === 13) {
      const cadenceRpm = b[10]!;
      this.data({ cadenceRpm, powerW: Math.round(echelonPower(this.level, cadenceRpm)) });
    }
  }

  setLevel(fraction: number): Promise<void> {
    const level = 1 + Math.round(clamp(fraction, 0, 1) * (LEVELS - 1));
    return this.send('level', echelonFrame(0xb1, [level]));
  }
  async setErg(): Promise<void> {}
  async setSim(): Promise<void> {}
}
