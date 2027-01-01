/** Normalise 16-bit SIG ids and 128-bit strings to the lowercase 128-bit form Web Bluetooth reports. */
export function uuid128(id: number | string): string {
  if (typeof id === 'number') {
    return `0000${id.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
  }
  const s = id.toLowerCase();
  if (/^[0-9a-f]{4}$/.test(s)) return `0000${s}-0000-1000-8000-00805f9b34fb`;
  if (/^0x[0-9a-f]{4}$/.test(s)) return `0000${s.slice(2)}-0000-1000-8000-00805f9b34fb`;
  return s;
}

export function sameUuid(a: number | string, b: number | string): boolean {
  return uuid128(a) === uuid128(b);
}

export function shortName(id: string): string {
  const s = uuid128(id);
  const m = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/.exec(s);
  const known = KNOWN_NAMES[s];
  if (m) return known ? `0x${m[1]} ${known}` : `0x${m[1]}`;
  return known ? `${s} ${known}` : s;
}

export const UUID = {
  // Services
  FTMS: uuid128(0x1826),
  CPS: uuid128(0x1818),
  HRS: uuid128(0x180d),
  CSC: uuid128(0x1816),
  DIS: uuid128(0x180a),
  BAS: uuid128(0x180f),
  FEC: '6e40fec1-b5a3-f393-e0a9-e50e24dcca9e',
  ZWIFT: '00000001-19ca-4651-86e5-fa29dcdd09d1',
  ZWIFT_RIDE: uuid128(0xfc82),
  WAHOO_FITNESS_MACHINE: 'a026ee0b-0a7d-4ab3-97fa-f1500f9feb8b',
  NORDIC_DFU: uuid128(0xfe59),
  TACX_CONFIG: 'fe03a000-17d0-470a-8798-4ad3e1c1f35b',
  TACX_EXTRA: 'fe031000-17d0-470a-8798-4ad3e1c1f35b',
  WAHOO_EXTRA: 'a026ee01-0a7d-4ab3-97fa-f1500f9feb8b',
  WAHOO_SHIFTERS: 'a026ee0d-0a7d-4ab3-97fa-f1500f9feb8b',
  ELITE: '347b0001-7635-408b-8918-8ff3949ce592',
  KINETIC: 'e9410200-b434-446b-b5cc-36592fc4c724',
  CYCLEOPS: 'c0f4013a-a837-4165-bab9-654ef70747c6',
  BKOOL: 'f03eee01-4910-473c-be46-960948c2f59c',
  ECHELON: '0bf669f1-45f2-11e7-9598-0800200c9a66',
  OPEN_BIKE_CONTROL: 'd273f680-d548-419d-b9d1-fa0472345229',
  NORDIC_UART: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  THINKRIDER_SHIFTER: uuid128(0xfea0),
  // FTMS characteristics
  FTMS_FEATURE: uuid128(0x2acc),
  FTMS_INDOOR_BIKE_DATA: uuid128(0x2ad2),
  FTMS_SUPPORTED_RESISTANCE_RANGE: uuid128(0x2ad6),
  FTMS_SUPPORTED_POWER_RANGE: uuid128(0x2ad8),
  FTMS_CONTROL_POINT: uuid128(0x2ad9),
  FTMS_STATUS: uuid128(0x2ada),
  // CPS
  CPS_MEASUREMENT: uuid128(0x2a63),
  CPS_FEATURE: uuid128(0x2a65),
  WAHOO_TRAINER: 'a026e005-0a7d-4ab3-97fa-f1500f9feb8b',
  // CSC
  CSC_MEASUREMENT: uuid128(0x2a5b),
  // HR
  HR_MEASUREMENT: uuid128(0x2a37),
  // Battery
  BATTERY_LEVEL: uuid128(0x2a19),
  // DIS
  MANUFACTURER_NAME: uuid128(0x2a29),
  MODEL_NUMBER: uuid128(0x2a24),
  FIRMWARE_REVISION: uuid128(0x2a26),
  // FE-C over BLE
  FEC_NOTIFY: '6e40fec2-b5a3-f393-e0a9-e50e24dcca9e',
  FEC_WRITE: '6e40fec3-b5a3-f393-e0a9-e50e24dcca9e',
  // Zwift
  ZWIFT_ASYNC: '00000002-19ca-4651-86e5-fa29dcdd09d1',
  ZWIFT_SYNC_RX: '00000003-19ca-4651-86e5-fa29dcdd09d1',
  ZWIFT_SYNC_TX: '00000004-19ca-4651-86e5-fa29dcdd09d1',
  ZWIFT_UNKNOWN6: '00000006-19ca-4651-86e5-fa29dcdd09d1',
  // Trainer brands with their own protocol (docs/PROTOCOLS.md §11)
  ELITE_CONTROL: '347b0010-7635-408b-8918-8ff3949ce592',
  ELITE_CONTROL2: '347b0018-7635-408b-8918-8ff3949ce592',
  ELITE_SQUARE_BUTTONS: '347b0043-7635-408b-8918-8ff3949ce592',
  ELITE_SQUARE_BUTTONS_ALT: '347b0045-7635-408b-8918-8ff3949ce592',
  KINETIC_POWER: 'e9410201-b434-446b-b5cc-36592fc4c724',
  KINETIC_CONTROL: 'e9410203-b434-446b-b5cc-36592fc4c724',
  CYCLEOPS_CONTROL: 'ca31a533-a858-4dc7-a650-fdeb6dad4c14',
  BKOOL_CONTROL: 'f03ee002-4910-473c-be46-960948c2f59c',
  ECHELON_WRITE: '0bf669f2-45f2-11e7-9598-0800200c9a66',
  ECHELON_NOTIFY1: '0bf669f3-45f2-11e7-9598-0800200c9a66',
  ECHELON_NOTIFY2: '0bf669f4-45f2-11e7-9598-0800200c9a66',
  // Controllers (docs/PROTOCOLS.md §12)
  WAHOO_SHIFTER_BUTTONS: 'a026e03c-0a7d-4ab3-97fa-f1500f9feb8b',
  OBC_BUTTONS: 'd273f681-d548-419d-b9d1-fa0472345229',
  OBC_APP_INFO: 'd273f683-d548-419d-b9d1-fa0472345229',
  NORDIC_UART_TX: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
  THINKRIDER_BUTTONS: uuid128(0xfea1),
} as const;

const KNOWN_NAMES: Record<string, string> = {
  [UUID.FTMS]: 'Fitness Machine',
  [UUID.CPS]: 'Cycling Power',
  [UUID.HRS]: 'Heart Rate',
  [UUID.CSC]: 'Cycling Speed and Cadence',
  [UUID.DIS]: 'Device Information',
  [UUID.BAS]: 'Battery',
  [UUID.FEC]: 'Tacx FE-C',
  [UUID.ZWIFT]: 'Zwift',
  [UUID.ZWIFT_RIDE]: 'Zwift Ride',
  [UUID.WAHOO_FITNESS_MACHINE]: 'Wahoo Fitness Machine',
  [UUID.NORDIC_DFU]: 'Nordic DFU',
  [UUID.FTMS_FEATURE]: 'FTMS Feature',
  [UUID.FTMS_INDOOR_BIKE_DATA]: 'Indoor Bike Data',
  [UUID.FTMS_SUPPORTED_POWER_RANGE]: 'Supported Power Range',
  [UUID.FTMS_CONTROL_POINT]: 'FTMS Control Point',
  [UUID.FTMS_STATUS]: 'FTMS Status',
  [UUID.CPS_MEASUREMENT]: 'Cycling Power Measurement',
  [UUID.CPS_FEATURE]: 'Cycling Power Feature',
  [UUID.WAHOO_TRAINER]: 'Wahoo Trainer (legacy)',
  [UUID.HR_MEASUREMENT]: 'Heart Rate Measurement',
  [UUID.BATTERY_LEVEL]: 'Battery Level',
  [UUID.MANUFACTURER_NAME]: 'Manufacturer Name',
  [UUID.MODEL_NUMBER]: 'Model Number',
  [UUID.FIRMWARE_REVISION]: 'Firmware Revision',
  [UUID.FEC_NOTIFY]: 'FE-C notify (trainer→app)',
  [UUID.FEC_WRITE]: 'FE-C write (app→trainer)',
  [UUID.ZWIFT_ASYNC]: 'Zwift ASYNC (notify)',
  [UUID.ZWIFT_SYNC_RX]: 'Zwift SYNC_RX (write)',
  [UUID.ZWIFT_SYNC_TX]: 'Zwift SYNC_TX (indicate)',
  [UUID.ZWIFT_UNKNOWN6]: 'Zwift 0006',
  [UUID.CSC_MEASUREMENT]: 'CSC Measurement',
  [UUID.FTMS_SUPPORTED_RESISTANCE_RANGE]: 'Supported Resistance Range',
  [UUID.ELITE]: 'Elite',
  [UUID.ELITE_CONTROL]: 'Elite control',
  [UUID.KINETIC]: 'Kinetic',
  [UUID.CYCLEOPS]: 'CycleOps/Saris',
  [UUID.BKOOL]: 'Bkool',
  [UUID.ECHELON]: 'Echelon',
  [UUID.WAHOO_SHIFTERS]: 'Wahoo shifters',
  [UUID.OPEN_BIKE_CONTROL]: 'OpenBikeControl',
  [UUID.NORDIC_UART]: 'Nordic UART',
};

/** Services we may want to access on any device (Web Bluetooth requires listing them up front). */
export const ALL_OPTIONAL_SERVICES: string[] = [
  UUID.FTMS,
  UUID.CPS,
  UUID.HRS,
  UUID.CSC,
  UUID.DIS,
  UUID.BAS,
  UUID.FEC,
  UUID.ZWIFT,
  UUID.ZWIFT_RIDE,
  UUID.WAHOO_FITNESS_MACHINE,
  UUID.NORDIC_DFU,
  UUID.TACX_CONFIG,
  UUID.TACX_EXTRA,
  UUID.WAHOO_EXTRA,
  UUID.WAHOO_SHIFTERS,
  UUID.ELITE,
  UUID.KINETIC,
  UUID.CYCLEOPS,
  UUID.BKOOL,
  UUID.ECHELON,
  UUID.OPEN_BIKE_CONTROL,
  UUID.NORDIC_UART,
  UUID.THINKRIDER_SHIFTER,
];
