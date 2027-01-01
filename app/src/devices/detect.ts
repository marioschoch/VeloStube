import type { BleDevice, GattServer } from '@/ble/types';
import { connectGatt, tryGetChar, tryGetService } from '@/ble/gatt';
import { UUID } from '@/ble/uuids';
import type { AnyTrainer, TrainerKind } from '@/trainer/types';
import type { BleTrainerBase } from './bleTrainerBase';
import { BkoolTrainer } from './brands/BkoolTrainer';
import { CycleOpsTrainer } from './brands/CycleOpsTrainer';
import { EchelonBike } from './brands/EchelonBike';
import { EliteTrainer } from './brands/EliteTrainer';
import { KineticTrainer } from './brands/KineticTrainer';
import { FecTrainer } from './fec/FecTrainer';
import { FtmsTrainer } from './ftms/FtmsTrainer';
import { ReadOnlyTrainer } from './readonly/ReadOnlyTrainer';
import { WahooLegacyTrainer } from './wahoo/WahooLegacyTrainer';

export type DetectedKind = Exclude<TrainerKind, 'sim'>;

export interface TrainerServices {
  ftms: boolean;
  fec: boolean;
  cps: boolean;
  wahooChar: boolean;
  csc?: boolean;
  elite?: boolean;
  kinetic?: boolean;
  cycleops?: boolean;
  bkool?: boolean;
  echelon?: boolean;
}

/**
 * Every protocol a device might be driven with, best first (SPEC §4.1): FTMS → FE-C → Wahoo → brand protocols →
 * read-only. The next one is tried when setting up the previous one fails or it can't control the brake.
 */
export function trainerKinds(p: TrainerServices): DetectedKind[] {
  const out: DetectedKind[] = [];
  if (p.ftms) out.push('ftms');
  if (p.fec) out.push('fec');
  if (p.cps && p.wahooChar) out.push('wahoo-legacy');
  if (p.bkool) out.push('bkool');
  if (p.elite) out.push('elite');
  if (p.kinetic) out.push('kinetic');
  if (p.cycleops) out.push('cycleops');
  if (p.echelon) out.push('echelon');
  if (p.ftms || p.cps || p.csc) out.push('readonly');
  return out;
}

export async function probeServer(server: GattServer): Promise<TrainerServices> {
  const has = async (uuid: string, char?: string) => {
    const svc = await tryGetService(server, uuid);
    return !!svc && (!char || !!(await tryGetChar(svc, char)));
  };
  return {
    ftms: await has(UUID.FTMS),
    fec: await has(UUID.FEC),
    cps: await has(UUID.CPS),
    wahooChar: await has(UUID.CPS, UUID.WAHOO_TRAINER),
    csc: await has(UUID.CSC),
    // The Elite service is also on the Square shifter, which has no brake.
    elite: await has(UUID.ELITE, UUID.ELITE_CONTROL),
    kinetic: await has(UUID.KINETIC),
    cycleops: await has(UUID.CYCLEOPS, UUID.CYCLEOPS_CONTROL),
    bkool: await has(UUID.BKOOL, UUID.BKOOL_CONTROL),
    echelon: await has(UUID.ECHELON),
  };
}

export class NotATrainerError extends Error {
  constructor() {
    super('no-trainer');
  }
}

const DRIVERS: Record<DetectedKind, new (device: BleDevice) => BleTrainerBase & AnyTrainer> = {
  ftms: FtmsTrainer,
  fec: FecTrainer,
  'wahoo-legacy': WahooLegacyTrainer,
  elite: EliteTrainer,
  kinetic: KineticTrainer,
  cycleops: CycleOpsTrainer,
  bkool: BkoolTrainer,
  echelon: EchelonBike,
  readonly: ReadOnlyTrainer,
};

/** Can the brake be told anything at all? */
export function isControllable(t: Pick<AnyTrainer, 'caps'>): boolean {
  return t.caps.erg || t.caps.sim || !!t.caps.level;
}

/** Connect, probe the services and construct the best driver (not set up yet). */
export async function createTrainer(device: BleDevice): Promise<AnyTrainer> {
  const kind = trainerKinds(await probeServer(await connectGatt(device, 3)))[0];
  if (!kind) throw new NotATrainerError();
  return new DRIVERS[kind](device);
}

/**
 * Connect to a trainer with the first protocol that works. `prepare` runs on each driver before it is set up
 * (rider weight, log).
 */
export async function connectTrainer(
  device: BleDevice,
  prepare: (t: AnyTrainer) => Promise<void> = async () => {},
): Promise<AnyTrainer> {
  let kinds = trainerKinds(await probeServer(await connectGatt(device, 3)));
  // The link may drop while looking around; then the services only seem to be missing.
  if (!device.gatt?.connected) kinds = trainerKinds(await probeServer(await connectGatt(device, 3)));
  if (kinds.length === 0) throw new NotATrainerError();
  let firstError: unknown = null;
  for (const kind of kinds) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const t = new DRIVERS[kind](device);
      await prepare(t);
      try {
        await t.connect();
      } catch (err) {
        firstError ??= err;
        t.abandon();
        if (device.gatt?.connected) break; // this protocol doesn't work here
        continue; // the link dropped: same protocol once more
      }
      // Data but no control: another protocol of the same device may have it. Read-only comes last anyway.
      if (isControllable(t) || kind === 'readonly' || kind === kinds[kinds.length - 1]) return t;
      t.abandon();
      break;
    }
  }
  throw firstError instanceof Error ? firstError : new NotATrainerError();
}
