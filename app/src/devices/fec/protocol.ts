/**
 * ANT+ FE-C over BLE (Tacx). Frames are ANT messages: A4, len, msgId, channel, 8-byte page, XOR checksum.
 * PROTOCOLS.md §2.
 */
import { clamp } from '@/ble/bytes';

export const ANT_SYNC = 0xa4;
export const ANT_BROADCAST = 0x4e;
export const ANT_ACKNOWLEDGED = 0x4f;
export const FEC_CHANNEL = 0x05;

export const FEC_PAGE = {
  GENERAL: 16,
  TRAINER: 25,
  BASIC_RESISTANCE: 48,
  TARGET_POWER: 49,
  WIND_RESISTANCE: 50,
  TRACK_RESISTANCE: 51,
  CAPABILITIES: 54,
  USER_CONFIG: 55,
  REQUEST: 70,
  COMMAND_STATUS: 71,
} as const;

export function xorChecksum(bytes: Uint8Array, end = bytes.length): number {
  let x = 0;
  for (let i = 0; i < end; i++) x ^= bytes[i]!;
  return x;
}

/** Wrap an 8-byte data page into an acknowledged ANT message. */
export function frame(page: Uint8Array, msgId = ANT_ACKNOWLEDGED, channel = FEC_CHANNEL): Uint8Array {
  if (page.length !== 8) throw new Error('FE-C page must be 8 bytes');
  const out = new Uint8Array(13);
  out[0] = ANT_SYNC;
  out[1] = 0x09;
  out[2] = msgId;
  out[3] = channel;
  out.set(page, 4);
  out[12] = xorChecksum(out, 12);
  return out;
}

export interface AntMessage {
  msgId: number;
  channel: number;
  page: Uint8Array;
  checksumOk: boolean;
}

/** Parse one ANT message (from the FE-C notify characteristic). */
export function unframe(bytes: Uint8Array): AntMessage | null {
  if (bytes.length < 5 || bytes[0] !== ANT_SYNC) return null;
  const len = bytes[1]!;
  if (bytes.length < len + 4) return null;
  const msgId = bytes[2]!;
  const channel = bytes[3]!;
  const page = bytes.slice(4, 4 + len - 1);
  const checksumOk = xorChecksum(bytes, len + 3) === bytes[len + 3];
  return { msgId, channel, page, checksumOk };
}

function blankPage(n: number): Uint8Array {
  const p = new Uint8Array(8).fill(0xff);
  p[0] = n;
  return p;
}

/** Page 48 — basic resistance, 0–100 % in 0.5 % steps (byte 7). */
export function encodeBasicResistance(fraction: number): Uint8Array {
  const p = blankPage(FEC_PAGE.BASIC_RESISTANCE);
  p[7] = clamp(Math.round(fraction * 200), 0, 200);
  return p;
}

/** Page 70 — ask the trainer to send a page once. */
export function encodePageRequest(page: number): Uint8Array {
  const p = blankPage(FEC_PAGE.REQUEST);
  p[5] = 0x01; // send once, any reply type
  p[6] = page;
  p[7] = 0x01; // request a data page
  return p;
}

/** Page 49 — target power in 0.25 W units (bytes 6–7). */
export function encodeTargetPower(watts: number): Uint8Array {
  const p = blankPage(FEC_PAGE.TARGET_POWER);
  const v = clamp(Math.round(watts / 0.25), 0, 4000 * 4);
  p[6] = v & 0xff;
  p[7] = (v >> 8) & 0xff;
  return p;
}

/** Page 51 — grade (0.01 %, −200 % offset) and crr (5×10⁻⁵). */
export function encodeTrackResistance(gradePct: number, crr: number): Uint8Array {
  const p = blankPage(FEC_PAGE.TRACK_RESISTANCE);
  const g = clamp(Math.round((gradePct + 200) / 0.01), 0, 40000);
  p[5] = g & 0xff;
  p[6] = (g >> 8) & 0xff;
  p[7] = clamp(Math.round(crr / 0.00005), 0, 254);
  return p;
}

/** Page 50 — wind resistance coefficient (0.01 kg/m), wind speed (km/h, +127 offset), drafting factor (0.01). */
export function encodeWindResistance(cwKgPerM: number, windKmh = 0, draftingFactor = 1): Uint8Array {
  const p = blankPage(FEC_PAGE.WIND_RESISTANCE);
  p[5] = clamp(Math.round(cwKgPerM / 0.01), 0, 186);
  p[6] = clamp(Math.round(windKmh + 127), 0, 254);
  p[7] = clamp(Math.round(draftingFactor / 0.01), 0, 100);
  return p;
}

/** Page 55 — user configuration. Bike weight is 12 bits in 0.05 kg. */
export function encodeUserConfig(riderKg: number, bikeKg: number, wheelDiameterM = 0.7): Uint8Array {
  const p = new Uint8Array(8);
  p[0] = FEC_PAGE.USER_CONFIG;
  const uw = clamp(Math.round(riderKg / 0.01), 0, 0xfffe);
  p[1] = uw & 0xff;
  p[2] = (uw >> 8) & 0xff;
  p[3] = 0xff; // reserved
  const bw = clamp(Math.round(bikeKg / 0.05), 0, 1000);
  p[4] = ((bw & 0x0f) << 4) | 0x0f; // hi nibble bike weight LSN, lo nibble wheel diameter offset invalid
  p[5] = (bw >> 4) & 0xff;
  p[6] = clamp(Math.round(wheelDiameterM / 0.01), 0, 254);
  p[7] = 0x00; // gear ratio invalid
  return p;
}

export interface GeneralFeData {
  page: 16;
  equipmentType: number;
  elapsedTimeS: number;
  distanceM: number;
  speedKmh: number;
  hrBpm?: number;
  feState: number;
}

export interface TrainerFeData {
  page: 25;
  eventCount: number;
  cadenceRpm?: number;
  accumulatedPowerW: number;
  powerW?: number;
  trainerStatus: number;
  feState: number;
}

export interface CommandStatus {
  page: 71;
  lastCommandPage: number;
  sequence: number;
  status: number;
}

/** Page 54 — what the trainer's brake can do. */
export interface FecCapabilities {
  page: 54;
  basicResistance: boolean;
  targetPower: boolean;
  simulation: boolean;
}

export type FecPageData = GeneralFeData | TrainerFeData | CommandStatus | FecCapabilities | { page: number };

export function parsePage(page: Uint8Array): FecPageData {
  const n = page[0]!;
  const dv = new DataView(page.buffer, page.byteOffset, page.byteLength);
  switch (n) {
    case FEC_PAGE.GENERAL: {
      const hr = page[6]!;
      const out: GeneralFeData = {
        page: 16,
        equipmentType: page[1]!,
        elapsedTimeS: page[2]! * 0.25,
        distanceM: page[3]!,
        speedKmh: dv.getUint16(4, true) * 0.001 * 3.6,
        feState: page[7]! >> 4,
      };
      if (hr !== 0xff && hr !== 0) out.hrBpm = hr;
      return out;
    }
    case FEC_PAGE.TRAINER: {
      const cad = page[2]!;
      const power = page[5]! | ((page[6]! & 0x0f) << 8);
      const out: TrainerFeData = {
        page: 25,
        eventCount: page[1]!,
        accumulatedPowerW: dv.getUint16(3, true),
        trainerStatus: page[6]! >> 4,
        feState: page[7]! >> 4,
      };
      if (cad !== 0xff) out.cadenceRpm = cad;
      if (power !== 0xfff) out.powerW = power;
      return out;
    }
    case FEC_PAGE.CAPABILITIES:
      return {
        page: 54,
        basicResistance: (page[7]! & 1) !== 0,
        targetPower: (page[7]! & 2) !== 0,
        simulation: (page[7]! & 4) !== 0,
      };
    case FEC_PAGE.COMMAND_STATUS:
      return { page: 71, lastCommandPage: page[1]!, sequence: page[2]!, status: page[3]! };
    default:
      return { page: n };
  }
}

/** Decoders for the outgoing pages (simulator + debug). */
export function decodeTargetPower(page: Uint8Array): number {
  return (page[6]! | (page[7]! << 8)) * 0.25;
}

export function decodeTrackResistance(page: Uint8Array): { gradePct: number; crr: number } {
  return { gradePct: (page[5]! | (page[6]! << 8)) * 0.01 - 200, crr: page[7]! * 0.00005 };
}

export function decodeWindResistance(page: Uint8Array): {
  cwKgPerM: number;
  windKmh: number;
  draftingFactor: number;
} {
  return { cwKgPerM: page[5]! * 0.01, windKmh: page[6]! - 127, draftingFactor: page[7]! * 0.01 };
}

export function decodeUserConfig(page: Uint8Array): {
  riderKg: number;
  bikeKg: number;
  wheelDiameterM: number;
} {
  const bw = (page[5]! << 4) | (page[4]! >> 4);
  return { riderKg: (page[1]! | (page[2]! << 8)) * 0.01, bikeKg: bw * 0.05, wheelDiameterM: page[6]! * 0.01 };
}

/** Encoders for incoming pages (simulator/test fixtures). */
export function encodeTrainerPage(p: {
  eventCount: number;
  cadenceRpm: number;
  accPower: number;
  powerW: number;
}): Uint8Array {
  const page = new Uint8Array(8);
  page[0] = FEC_PAGE.TRAINER;
  page[1] = p.eventCount & 0xff;
  page[2] = clamp(Math.round(p.cadenceRpm), 0, 254);
  page[3] = p.accPower & 0xff;
  page[4] = (p.accPower >> 8) & 0xff;
  const pw = clamp(Math.round(p.powerW), 0, 4094);
  page[5] = pw & 0xff;
  page[6] = (pw >> 8) & 0x0f;
  page[7] = 0x30; // FE state IN_USE (3) in hi nibble
  return page;
}

export function encodeGeneralPage(p: {
  elapsedS: number;
  distanceM: number;
  speedKmh: number;
  hrBpm?: number;
}): Uint8Array {
  const page = new Uint8Array(8);
  page[0] = FEC_PAGE.GENERAL;
  page[1] = 25; // equipment type: trainer
  page[2] = Math.round(p.elapsedS / 0.25) & 0xff;
  page[3] = Math.round(p.distanceM) & 0xff;
  const v = clamp(Math.round(p.speedKmh / 3.6 / 0.001), 0, 0xfffe);
  page[4] = v & 0xff;
  page[5] = (v >> 8) & 0xff;
  page[6] = p.hrBpm ?? 0xff;
  page[7] = 0x30;
  return page;
}

/** Page 71 — command status (trainer → app): last command page, sequence, status (0 = pass), 4 data bytes. */
export function encodeCommandStatus(lastCommandPage: number, sequence: number, status = 0): Uint8Array {
  const page = new Uint8Array(8).fill(0xff);
  page[0] = FEC_PAGE.COMMAND_STATUS;
  page[1] = lastCommandPage & 0xff;
  page[2] = sequence & 0xff;
  page[3] = status & 0xff;
  return page;
}

export const FEC_COMMAND_STATUS = {
  PASS: 0,
  FAIL: 1,
  NOT_SUPPORTED: 2,
  REJECTED: 3,
  PENDING: 4,
  UNINITIALIZED: 0xff,
} as const;
