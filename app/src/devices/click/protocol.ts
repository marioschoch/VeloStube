/**
 * Zwift Click / Play / Ride protocol (PROTOCOLS.md §6). Message = type byte + protobuf.
 */
import { startsWith } from '@/ble/bytes';

export const RIDE_ON = Uint8Array.from([0x52, 0x69, 0x64, 0x65, 0x4f, 0x6e]); // "RideOn"
export const REQUEST_ENCRYPTED_HEADER = Uint8Array.from([0x01, 0x02]);

export const MSG = {
  PLAY_BUTTONS: 0x07,
  RIDE_BUTTONS: 0x23,
  CLICK_BUTTONS: 0x37,
  IDLE: 0x15,
  BATTERY: 0x19,
  DISCONNECT: 0xfe,
} as const;

/** Device type byte in manufacturer data (company id 0x094A). */
export const DEVICE_TYPE: Record<number, string> = {
  0x02: 'Zwift Play (rechts)',
  0x03: 'Zwift Play (links)',
  0x07: 'Zwift Ride (rechts)',
  0x08: 'Zwift Ride (links)',
  0x09: 'Zwift Click',
  0x0a: 'Zwift Click V2 (rechts)',
  0x0b: 'Zwift Click V2 (links)',
};

export type ClickVariant = 'click-v1' | 'play' | 'click-v2' | 'unknown';

export interface HandshakeResponse {
  variant: ClickVariant;
  header: [number, number];
  /** Device public key (64 B) when the encrypted handshake was used. */
  devicePublicKey?: Uint8Array;
}

/** Plain handshake: just "RideOn" (BikeControl approach; messages stay unencrypted). */
export function buildPlainHandshake(): Uint8Array {
  return RIDE_ON.slice();
}

/** Newer controllers (service 0xFC82: Ride, Click V2) expect two more bytes before they send buttons. */
export function buildRideHandshake(): Uint8Array {
  return Uint8Array.from([...RIDE_ON, 0x02, 0x03]);
}

/** Encrypted handshake: "RideOn" + 01 02 + 64-byte app public key (zwiftplay / virtual-cog). */
export function buildEncryptedHandshake(appPublicRaw64: Uint8Array): Uint8Array {
  const out = new Uint8Array(6 + 2 + 64);
  out.set(RIDE_ON, 0);
  out.set(REQUEST_ENCRYPTED_HEADER, 6);
  out.set(appPublicRaw64, 8);
  return out;
}

export function isRideOn(bytes: Uint8Array): boolean {
  return startsWith(bytes, RIDE_ON);
}

export function parseHandshakeResponse(bytes: Uint8Array): HandshakeResponse | null {
  if (!isRideOn(bytes)) return null;
  const h0 = bytes[6] ?? 0;
  const h1 = bytes[7] ?? 0;
  const variant: ClickVariant =
    h0 === 0x01 && h1 === 0x03
      ? 'click-v1'
      : h0 === 0x01 && h1 === 0x04
        ? 'play'
        : h0 === 0x02 && h1 === 0x03
          ? 'click-v2'
          : 'unknown';
  const r: HandshakeResponse = { variant, header: [h0, h1] };
  if (bytes.length >= 8 + 64) r.devicePublicKey = bytes.slice(8, 72);
  return r;
}

/** Click V2 "stopped/locked" responses (BikeControl): ff 05 00 ea 05 / ff 05 00 fa 05. */
export function isLockedResponse(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0xff &&
    bytes[1] === 0x05 &&
    bytes[2] === 0x00 &&
    (bytes[3] === 0xea || bytes[3] === 0xfa) &&
    bytes[4] === 0x05
  );
}

// ---- minimal protobuf reader (varint fields only, skips others) ----

export function readVarint(buf: Uint8Array, pos: number): [number, number] {
  let result = 0;
  let shift = 0;
  let p = pos;
  while (p < buf.length) {
    const b = buf[p++]!;
    result += (b & 0x7f) * 2 ** shift;
    if ((b & 0x80) === 0) return [result, p];
    shift += 7;
    if (shift > 49) throw new Error('varint too long');
  }
  throw new Error('truncated varint');
}

/** Returns field number → last varint value (other wire types are skipped). */
export function readVarintFields(buf: Uint8Array): Map<number, number> {
  const out = new Map<number, number>();
  let p = 0;
  while (p < buf.length) {
    const [key, np] = readVarint(buf, p);
    p = np;
    const field = Math.floor(key / 8);
    const wire = key & 7;
    if (wire === 0) {
      const [v, np2] = readVarint(buf, p);
      out.set(field, v);
      p = np2;
    } else if (wire === 2) {
      const [len, np2] = readVarint(buf, p);
      p = np2 + len;
    } else if (wire === 5) p += 4;
    else if (wire === 1) p += 8;
    else throw new Error(`unsupported wire type ${wire}`);
  }
  return out;
}

export function writeVarint(v: number): number[] {
  const out: number[] = [];
  let x = v;
  while (x >= 0x80) {
    out.push((x % 128) | 0x80);
    x = Math.floor(x / 128);
  }
  out.push(x);
  return out;
}

/** Button states as a map name → pressed. */
export type ButtonStates = Record<string, boolean>;

/** Zwift Play: both halves send the same fields; field 1 says which half it is. */
const PLAY_RIGHT: Record<number, string> = { 2: 'y', 3: 'z', 4: 'a', 5: 'b', 6: 'shiftR', 7: 'onR' };
const PLAY_LEFT: Record<number, string> = {
  2: 'up',
  3: 'left',
  4: 'right',
  5: 'down',
  6: 'shiftL',
  7: 'onL',
};
/** Paddle travel −100…100 (field 8, zigzag) from which it counts as a press. */
const PADDLE_PRESSED = 50;

export const RIDE_MASKS: Record<string, number> = {
  left: 0x1,
  up: 0x2,
  right: 0x4,
  down: 0x8,
  a: 0x10,
  b: 0x20,
  y: 0x40,
  z: 0x80,
  shiftUpL: 0x100,
  shiftDnL: 0x200,
  powerUpL: 0x400,
  onOffL: 0x800,
  shiftUpR: 0x1000,
  shiftDnR: 0x2000,
  powerUpR: 0x4000,
  onOffR: 0x8000,
};

export type ParsedMessage =
  | { type: 'buttons'; states: ButtonStates }
  | { type: 'battery'; percent: number }
  | { type: 'idle' }
  | { type: 'disconnect' }
  | { type: 'unknown'; msgType: number };

/** Parse a decrypted (or plain) message: type byte + protobuf. Enum 0 = pressed (ON), 1 = released (OFF). */
export function parseMessage(data: Uint8Array, prefix = 'click'): ParsedMessage {
  const t = data[0];
  const body = data.subarray(1);
  switch (t) {
    case MSG.CLICK_BUTTONS: {
      const f = readVarintFields(body);
      return {
        type: 'buttons',
        states: { [`${prefix}.plus`]: f.get(1) === 0, [`${prefix}.minus`]: f.get(2) === 0 },
      };
    }
    case MSG.PLAY_BUTTONS: {
      const f = readVarintFields(body);
      const states: ButtonStates = {};
      const right = f.get(1) === 0;
      for (const [field, name] of Object.entries(right ? PLAY_RIGHT : PLAY_LEFT))
        states[`play.${name}`] = f.get(Number(field)) === 0;
      const z = f.get(8) ?? 0;
      const travel = z % 2 === 0 ? z / 2 : -(z + 1) / 2;
      states[right ? 'play.paddleR' : 'play.paddleL'] = Math.abs(travel) >= PADDLE_PRESSED;
      return { type: 'buttons', states };
    }
    case MSG.RIDE_BUTTONS: {
      const f = readVarintFields(body);
      const map = f.get(1) ?? 0xffffffff;
      const states: ButtonStates = {};
      for (const [name, mask] of Object.entries(RIDE_MASKS)) states[`ride.${name}`] = (map & mask) === 0; // cleared bit = pressed
      return { type: 'buttons', states };
    }
    case MSG.BATTERY: {
      const f = readVarintFields(body);
      return { type: 'battery', percent: f.get(1) ?? 0 };
    }
    case MSG.IDLE:
      return { type: 'idle' };
    case MSG.DISCONNECT:
      return { type: 'disconnect' };
    default:
      return { type: 'unknown', msgType: t ?? -1 };
  }
}

/** Encode a Click v1 button frame (simulator / tests). */
export function encodeClickButtons(plusPressed: boolean, minusPressed: boolean): Uint8Array {
  return Uint8Array.from([MSG.CLICK_BUTTONS, 0x08, plusPressed ? 0 : 1, 0x10, minusPressed ? 0 : 1]);
}

export function encodeBattery(percent: number): Uint8Array {
  return Uint8Array.from([MSG.BATTERY, 0x08, ...writeVarint(percent)]);
}

export function encodeRideButtons(pressed: string[]): Uint8Array {
  let map = 0xffffffff;
  for (const p of pressed) map = (map & ~(RIDE_MASKS[p] ?? 0)) >>> 0;
  return Uint8Array.from([MSG.RIDE_BUTTONS, 0x08, ...writeVarint(map >>> 0)]);
}
