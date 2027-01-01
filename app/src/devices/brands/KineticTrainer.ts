import type { GattServer } from '@/ble/types';
import { getChar, getService, subscribe } from '@/ble/gatt';
import { asBytes, clamp } from '@/ble/bytes';
import { UUID } from '@/ble/uuids';
import type { AnyTrainer, SimParams, TrainerCaps } from '@/trainer/types';
import { BrandTrainer } from './brandTrainer';

/**
 * Kinetic "Smart Control" (Rock and Roll Smart, Road Machine Smart). Every packet ends with a random byte that
 * seeds a running checksum; each payload byte is XOR-ed with it.
 */
const SEED = 0x42;
/** The checksum is linear: its value for each single bit, combined by XOR. */
const BIT_HASH = [0x91, 0xe3, 0x07, 0x0e, 0x1c, 0x38, 0x70, 0xe0];

function hash(state: number, byte: number): number {
  const x = state ^ byte;
  let h = 0;
  for (let bit = 0; bit < 8; bit++) if (x & (1 << bit)) h ^= BIT_HASH[bit]!;
  return h;
}

export function kineticEncode(payload: number[], nonce = Math.floor(Math.random() * 256)): Uint8Array {
  const out = new Uint8Array(payload.length + 1);
  let h = hash(SEED, nonce);
  payload.forEach((b, i) => {
    out[i] = (b & 0xff) ^ h;
    h = hash(h, b & 0xff);
  });
  out[payload.length] = nonce;
  return out;
}

export function kineticDecode(bytes: Uint8Array): Uint8Array {
  const n = bytes.length - 1;
  const out = new Uint8Array(Math.max(0, n));
  if (n < 1) return out;
  let h = hash(SEED, bytes[n]!);
  for (let i = 0; i < n; i++) {
    out[i] = bytes[i]! ^ h;
    h = hash(h, out[i]!);
  }
  return out;
}

const u16 = (v: number) => [(v >> 8) & 0xff, v & 0xff];

const SET_PERFORMANCE = 0x00;
const MODE = { ERG: 0, BRAKE: 2, SIM: 3 } as const;

export function kineticErg(watts: number): number[] {
  return [SET_PERFORMANCE, MODE.ERG, ...u16(clamp(Math.round(watts), 0, 0xffff))];
}

export function kineticLevel(fraction: number): number[] {
  return [SET_PERFORMANCE, MODE.BRAKE, ...u16(Math.round(clamp(fraction, 0, 1) * 0xffff))];
}

export function kineticSim(massKg: number, p: SimParams): number[] {
  return [
    SET_PERFORMANCE,
    MODE.SIM,
    ...u16(clamp(Math.round(massKg * 100), 0, 0xffff)),
    ...u16(clamp(Math.round(p.crr * 10000), 0, 0xffff)),
    ...u16(clamp(Math.round(p.cwKgPerM * 10000), 0, 0xffff)),
    ...u16(Math.round(clamp(p.gradePct, -45, 45) * 100)),
    ...u16(clamp(Math.round(p.windMps * 100), -32768, 32767)),
  ];
}

/** Ticks (1/10 000 s) per roller turn → km/h, on units that don't send the speed itself. */
const ROLLER_TICKS_KMH = 6107.256;

export function parseKineticPower(
  bytes: Uint8Array,
): { powerW: number; cadenceRpm: number; speedKmh: number } | null {
  if (bytes.length < 14) return null;
  const d = kineticDecode(bytes);
  const at16 = (i: number) => (d[i]! << 8) | d[i + 1]!;
  let speedKmh: number;
  if (bytes.length >= 18) speedKmh = ((at16(13) * 0x10000 + at16(15)) as number) / 1000;
  else {
    const ticks = at16(5);
    speedKmh = ticks === 0 || ticks === 0xffff ? 0 : ROLLER_TICKS_KMH / ticks;
  }
  return { powerW: at16(3), cadenceRpm: d[12]!, speedKmh };
}

export class KineticTrainer extends BrandTrainer implements AnyTrainer {
  readonly kind = 'kinetic' as const;
  override caps: TrainerCaps = { erg: true, sim: true, level: true };
  private massKg = 84;

  protected async setup(server: GattServer): Promise<void> {
    const svc = await getService(server, UUID.KINETIC);
    const power = await getChar(svc, UUID.KINETIC_POWER);
    this.openControl(await getChar(svc, UUID.KINETIC_CONTROL));
    this.unsubs.push(
      await subscribe(power, (dv) => {
        const d = parseKineticPower(asBytes(dv));
        if (d) this.data(d);
      }),
    );
  }

  async setUserConfig(cfg: { riderKg: number; bikeKg: number }): Promise<void> {
    this.massKg = cfg.riderKg + cfg.bikeKg;
  }

  setErg(watts: number): Promise<void> {
    return this.send('target', kineticEncode(kineticErg(watts)));
  }
  setSim(p: SimParams): Promise<void> {
    return this.send('target', kineticEncode(kineticSim(this.massKg, p)));
  }
  setLevel(fraction: number): Promise<void> {
    return this.send('target', kineticEncode(kineticLevel(fraction)));
  }
}
