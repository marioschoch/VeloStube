import type { GattServer } from '@/ble/types';
import { subscribe, tryGetChar, tryGetService, type Unsubscribe } from '@/ble/gatt';
import { UUID } from '@/ble/uuids';
import { asBytes } from '@/ble/bytes';
import type { ButtonEvent } from '../click/types';

/** Buttons on the Wahoo KICKR BIKE: two id bytes, then pressed (bit 7) + counter. PROTOCOLS.md §12. */
const WAHOO_BUTTONS: Record<number, string> = {
  0x0001: 'wahoo.rightUp',
  0x8000: 'wahoo.rightDown',
  0x0008: 'wahoo.rightSteer',
  0x0200: 'wahoo.leftUp',
  0x0400: 'wahoo.leftDown',
  0x2000: 'wahoo.leftSteer',
  0x0004: 'wahoo.rightShiftUp',
  0x0002: 'wahoo.rightShiftDown',
  0x1000: 'wahoo.leftShiftUp',
  0x0800: 'wahoo.leftShiftDown',
  0x4000: 'wahoo.rightBrake',
  0x0100: 'wahoo.leftBrake',
};

export function parseWahooButton(bytes: Uint8Array): ButtonEvent | null {
  if (bytes.length !== 3) return null;
  const button = WAHOO_BUTTONS[(bytes[0]! << 8) | bytes[1]!];
  return button ? { button, pressed: (bytes[2]! & 0x80) !== 0 } : null;
}

export async function subscribeWahooShifters(
  server: GattServer,
  onButton: (e: ButtonEvent, raw: DataView) => void,
): Promise<Unsubscribe | null> {
  const svc = await tryGetService(server, UUID.WAHOO_SHIFTERS);
  const ch = svc && (await tryGetChar(svc, UUID.WAHOO_SHIFTER_BUTTONS));
  if (!ch) return null;
  return subscribe(ch, (dv) => {
    const e = parseWahooButton(asBytes(dv));
    if (e) onButton(e, dv);
  });
}
