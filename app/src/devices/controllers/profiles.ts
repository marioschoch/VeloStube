/**
 * Shifters and controllers with a simple protocol: one characteristic that reports button states.
 * Byte formats: PROTOCOLS.md §12.
 */
import { UUID } from '@/ble/uuids';
import type { ButtonStates } from '../click/protocol';

/** What a packet says: full or partial button states, or a button that was tapped (no release is sent). */
export type ControllerPacket = { states: ButtonStates } | { tap: string } | null;

export interface ControllerProfile {
  name: string;
  prefix: string;
  service: string;
  /** Tried in this order; all that exist are subscribed. */
  chars: string[];
  /** A new parser per connection (some formats carry counters). */
  parser: () => (b: Uint8Array) => ControllerPacket;
  /** Written once after subscribing. */
  hello?: { char: string; bytes: () => Uint8Array };
}

const SQUARE_BITS: [number, string][] = [
  [0x00000200, 'up'],
  [0x00000100, 'left'],
  [0x00000800, 'down'],
  [0x00000400, 'right'],
  [0x00002000, 'x'],
  [0x00001000, 'square'],
  [0x00008000, 'leftCampagnolo'],
  [0x00004000, 'leftBrake'],
  [0x00000002, 'leftShift1'],
  [0x00000001, 'leftShift2'],
  [0x02000000, 'y'],
  [0x01000000, 'a'],
  [0x08000000, 'b'],
  [0x04000000, 'z'],
  [0x20000000, 'circle'],
  [0x10000000, 'triangle'],
  [0x80000000, 'rightCampagnolo'],
  [0x40000000, 'rightBrake'],
  [0x00020000, 'rightShift1'],
  [0x00010000, 'rightShift2'],
];

/** Elite Square: bytes 3–6 are a bit map of the pressed buttons. */
export function parseSquare(b: Uint8Array): ControllerPacket {
  if (b.length < 7) return null;
  const map = ((b[3]! << 24) | (b[4]! << 16) | (b[5]! << 8) | b[6]!) >>> 0;
  const states: ButtonStates = {};
  for (const [bit, name] of SQUARE_BITS) states[`square.${name}`] = (map & bit) !== 0;
  return { states };
}

const OBC_BUTTONS: Record<number, string> = {
  0x01: 'shiftUp',
  0x02: 'shiftDown',
  0x10: 'up',
  0x11: 'down',
  0x12: 'left',
  0x13: 'right',
  0x14: 'select',
  0x15: 'back',
  0x16: 'menu',
  0x30: 'harder',
  0x31: 'easier',
  0x32: 'skip',
  0x33: 'pause',
  0x34: 'resume',
  0x35: 'lap',
  0x40: 'camera',
};

/** OpenBikeControl button state: `01`, then pairs of button id and state (0 = released). */
export function parseOpenBikeControl(b: Uint8Array): ControllerPacket {
  if (b[0] !== 0x01) return null;
  const states: ButtonStates = {};
  for (let i = 1; i + 1 < b.length; i += 2) {
    const name = OBC_BUTTONS[b[i]!];
    if (name) states[`obc.${name}`] = b[i + 1] !== 0;
  }
  return { states };
}

/** OpenBikeControl app information: `04`, version, app id, app version, buttons we understand. */
export function openBikeControlAppInfo(): Uint8Array {
  const text = (s: string) => {
    const b = [...new TextEncoder().encode(s)];
    return [b.length, ...b];
  };
  const ids = Object.keys(OBC_BUTTONS).map(Number);
  return Uint8Array.from([0x04, 0x01, ...text('velostube'), ...text('1.0'), ids.length, ...ids]);
}

/** Cycplus BC2: state of each lever in bytes 6/7 (1 or 4 = pressed), a change counter per lever in 8/9. */
export function cycplusParser(): (b: Uint8Array) => ControllerPacket {
  const counters: (number | undefined)[] = [undefined, undefined];
  return (b) => {
    if (b.length < 10) return null;
    const states: ButtonStates = {};
    ['plus', 'minus'].forEach((name, lever) => {
      if (b[8 + lever] === counters[lever]) return;
      counters[lever] = b[8 + lever];
      const s = b[6 + lever];
      states[`cycplus.${name}`] = s === 0x01 || s === 0x04;
    });
    return { states };
  };
}

/** ThinkRider VS200: one packet per press. */
export function parseThinkRider(b: Uint8Array): ControllerPacket {
  if (b.length !== 5 || b[0] !== 0xf3 || b[1] !== 0x05 || b[2] !== 0x03) return null;
  return { tap: b[3] === 1 ? 'thinkrider.plus' : 'thinkrider.minus' };
}

export const CONTROLLER_PROFILES: ControllerProfile[] = [
  {
    name: 'OpenBikeControl',
    prefix: 'obc',
    service: UUID.OPEN_BIKE_CONTROL,
    chars: [UUID.OBC_BUTTONS],
    parser: () => parseOpenBikeControl,
    hello: { char: UUID.OBC_APP_INFO, bytes: openBikeControlAppInfo },
  },
  {
    name: 'Elite Square',
    prefix: 'square',
    service: UUID.ELITE,
    chars: [UUID.ELITE_SQUARE_BUTTONS, UUID.ELITE_SQUARE_BUTTONS_ALT],
    parser: () => parseSquare,
  },
  {
    name: 'ThinkRider VS200',
    prefix: 'thinkrider',
    service: UUID.THINKRIDER_SHIFTER,
    chars: [UUID.THINKRIDER_BUTTONS],
    parser: () => parseThinkRider,
  },
  {
    name: 'Cycplus BC2',
    prefix: 'cycplus',
    service: UUID.NORDIC_UART,
    chars: [UUID.NORDIC_UART_TX],
    parser: cycplusParser,
  },
];
