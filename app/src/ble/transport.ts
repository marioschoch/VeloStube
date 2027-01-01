import type { BleDevice, DeviceRole } from './types';
import { ALL_OPTIONAL_SERVICES, UUID, uuid128 } from './uuids';

export const ZWIFT_COMPANY_ID = 0x094a;

/**
 * Names trainers advertise (case-sensitive prefixes). Most trainers also announce a service we filter for, but
 * many announce it only after a button press, or not at all, so the names widen the list.
 */
export const TRAINER_NAME_PREFIXES = [
  // Wahoo
  'KICKR',
  'Wahoo',
  'WAHOO',
  'HOI FRAME',
  // Tacx / Garmin
  'Tacx',
  'TACX',
  'NEO',
  'Neo',
  'FLUX',
  'Flux',
  'FLOW',
  'Vortex',
  'Bushido',
  'Genius',
  'Satori',
  // Elite
  'Elite',
  'ELITE',
  'DIRETO',
  'SUITO',
  'JUSTO',
  'AVANTI',
  'TUO',
  'ZUMO',
  'DRIVO',
  'RIVO',
  'KURA',
  'RAMPA',
  'QUBO',
  'NOVO',
  'TURNO',
  'MISURO',
  // Saris / CycleOps
  'Saris',
  'SARIS',
  'HAMMER',
  'MAGNUS',
  'INDOORCYCLE',
  // Others
  'BKOOL',
  'Bkool',
  'SMART CONTROL',
  'Zwift Hub',
  'JetBlack',
  'JETBLACK',
  'VOLT',
  'Magene',
  'XPLOVA',
  'NOZA',
  'THINK',
  'VANRYSEL',
  'Van Rysel',
  'Wattbike',
  'WATTBIKE',
  'STAGES',
  'Stages',
  'IC Bike',
  'IC BIKE',
  'SCHWINN',
  'ECH',
  'ROUVY',
  'DECATHLON',
  'D100',
  'D500',
];

const CONTROLLER_NAME_PREFIXES = ['Zwift', 'SQUARE', 'Square', 'CYCPLUS', 'Cycplus', 'THINK VS', 'VS200'];

/** `all`: list every Bluetooth device nearby, for devices the filters miss. */
export interface RequestExtras {
  services?: string[];
  all?: boolean;
}

const names = (list: string[]) => list.map((namePrefix) => ({ namePrefix }));
const services = (...list: string[]) => list.map((s) => ({ services: [s] }));

/** Chooser filters per role. Optional services must be listed up front (Web Bluetooth security model). */
export function requestOptionsFor(role: DeviceRole, extra: RequestExtras = {}): RequestDeviceOptions {
  const optionalServices = [
    ...new Set([...ALL_OPTIONAL_SERVICES, ...(extra.services ?? []).map((s) => uuid128(s))]),
  ];
  const everything = {
    acceptAllDevices: true,
    optionalServices,
    optionalManufacturerData: [ZWIFT_COMPANY_ID],
  } as RequestDeviceOptions;
  if (extra.all) return everything;
  switch (role) {
    case 'trainer':
      return {
        filters: [
          ...services(
            UUID.FTMS,
            UUID.FEC,
            UUID.CPS,
            UUID.WAHOO_FITNESS_MACHINE,
            UUID.ELITE,
            UUID.KINETIC,
            UUID.CYCLEOPS,
            UUID.BKOOL,
            UUID.ECHELON,
          ),
          ...names(TRAINER_NAME_PREFIXES),
        ],
        optionalServices,
      };
    case 'hr':
      return { filters: services(UUID.HRS), optionalServices };
    case 'power':
      return { filters: services(UUID.CPS), optionalServices };
    case 'cadence':
    case 'speed':
      return { filters: services(UUID.CSC), optionalServices };
    case 'click':
    case 'click2':
      return {
        filters: [
          ...names(CONTROLLER_NAME_PREFIXES),
          { manufacturerData: [{ companyIdentifier: ZWIFT_COMPANY_ID }] },
          ...services(
            UUID.ZWIFT,
            UUID.ZWIFT_RIDE,
            UUID.OPEN_BIKE_CONTROL,
            UUID.NORDIC_UART,
            UUID.THINKRIDER_SHIFTER,
          ),
        ],
        optionalServices,
        optionalManufacturerData: [ZWIFT_COMPANY_ID],
      } as RequestDeviceOptions;
    case 'debug':
    default:
      return everything;
  }
}

/** The same request without the newer options that iPhone/iPad implementations may not know. */
export function basicOptions(o: RequestDeviceOptions): RequestDeviceOptions {
  const src = o as RequestDeviceOptions & {
    filters?: BluetoothLEScanFilter[];
    acceptAllDevices?: boolean;
  };
  const filters = src.filters?.filter((f) => !('manufacturerData' in f));
  return filters?.length
    ? { filters, optionalServices: src.optionalServices ?? [] }
    : { acceptAllDevices: true, optionalServices: src.optionalServices ?? [] };
}

export async function requestRealDevice(role: DeviceRole, extra: RequestExtras = {}): Promise<BleDevice> {
  if (typeof navigator === 'undefined' || !navigator.bluetooth) {
    throw new Error('Web Bluetooth is not available');
  }
  const options = requestOptionsFor(role, extra);
  try {
    return (await navigator.bluetooth.requestDevice(options)) as unknown as BleDevice;
  } catch (err) {
    // An option this browser does not know: ask again with the plain ones (the chooser was never shown).
    if (!(err instanceof TypeError) && (err as Error | null)?.name !== 'NotSupportedError') throw err;
    return (await navigator.bluetooth.requestDevice(basicOptions(options))) as unknown as BleDevice;
  }
}
