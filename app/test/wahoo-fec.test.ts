import { describe, expect, it } from 'vitest';
import { asView, fromHex, toHex } from '@/ble/bytes';
import {
  decodeGrade,
  encodeErg,
  encodeGrade,
  encodeSimInit,
  encodeUnlock,
  encodeWheelCircumference,
  encodeWindSpeed,
  parseWahooResponse,
} from '@/devices/wahoo/protocol';
import {
  decodeTargetPower,
  decodeTrackResistance,
  decodeUserConfig,
  encodeTargetPower,
  encodeTrackResistance,
  encodeUserConfig,
  encodeWindResistance,
  frame,
  parsePage,
  unframe,
  xorChecksum,
} from '@/devices/fec/protocol';
import { trainerKinds } from '@/devices/detect';

describe('Wahoo legacy trainer characteristic', () => {
  it('unlock', () => expect(toHex(encodeUnlock())).toBe('20 ee fc'));
  it('ERG target uint16 W', () => expect(toHex(encodeErg(200))).toBe('42 c8 00'));
  it('grade 0 % = 0x8000, 5 % = (1.05)·32768', () => {
    expect(toHex(encodeGrade(0))).toBe('46 00 80');
    expect(toHex(encodeGrade(5))).toBe('46 66 86');
    expect(decodeGrade(asView(encodeGrade(-3.2)))).toBeCloseTo(-3.2, 2);
  });
  it('sim init: weight ×100, crr ×10000, cw ×1000', () => {
    expect(toHex(encodeSimInit(84, 0.004, 0.51))).toBe('43 d0 20 28 00 fe 01');
  });
  it('wind speed and wheel circumference', () => {
    expect(toHex(encodeWindSpeed(0))).toBe('47 00 80');
    expect(toHex(encodeWheelCircumference(2.105))).toBe('48 3a 52');
  });
  it('responses: 01 = success', () => {
    expect(parseWahooResponse(asView(fromHex('01 46 01 00 00 80')))).toEqual({ ok: true, op: 0x46 });
  });
});

describe('FE-C over BLE', () => {
  it('frames pages as acknowledged ANT messages with XOR checksum', () => {
    const f = frame(encodeTrackResistance(0, 0.004));
    expect(toHex(f)).toBe('a4 09 4f 05 33 ff ff ff ff 20 4e 50 ea');
    expect(xorChecksum(f, 12)).toBe(0xea);
  });

  it('page 51: grade with −200 % offset in 0.01 %, crr in 5e-5', () => {
    const p = encodeTrackResistance(4.5, 0.004);
    expect(toHex(p)).toBe('33 ff ff ff ff e2 4f 50'); // (4.5 + 200) / 0.01 = 20450 = 0x4fe2
  });

  it('page 49: target power in 0.25 W', () => {
    expect(toHex(encodeTargetPower(200))).toBe('31 ff ff ff ff ff 20 03');
    expect(decodeTargetPower(encodeTargetPower(237.25))).toBeCloseTo(237.25, 5);
  });

  it('page 50: wind resistance, wind speed +127, drafting factor', () => {
    expect(toHex(encodeWindResistance(0.51, 0, 1))).toBe('32 ff ff ff ff 33 7f 64');
  });

  it('page 55: user config round-trip (12-bit bike weight split across bytes 4/5)', () => {
    const p = encodeUserConfig(75.5, 8.95, 0.67);
    const d = decodeUserConfig(p);
    expect(d.riderKg).toBeCloseTo(75.5, 2);
    expect(d.bikeKg).toBeCloseTo(8.95, 2);
    expect(d.wheelDiameterM).toBeCloseTo(0.67, 2);
    expect(p[3]).toBe(0xff);
    expect(p[4]! & 0x0f).toBe(0x0f); // wheel diameter offset invalid
  });

  it('parses page 25 (trainer data)', () => {
    const msg = unframe(fromHex('a4 09 4e 05 19 10 5a 34 12 2c 31 30 00'));
    expect(msg?.msgId).toBe(0x4e);
    const d = parsePage(msg!.page) as { powerW: number; cadenceRpm: number; trainerStatus: number };
    expect(d.cadenceRpm).toBe(90);
    expect(d.powerW).toBe(300); // 0x12c
    expect(d.trainerStatus).toBe(3);
  });

  it('parses page 16 (general FE data)', () => {
    const d = parsePage(fromHex('10 19 28 64 c4 09 8c 30')) as {
      speedKmh: number;
      hrBpm: number;
      distanceM: number;
    };
    expect(d.speedKmh).toBeCloseTo(2.5 * 3.6, 5); // 2500 mm/s
    expect(d.hrBpm).toBe(140);
    expect(d.distanceM).toBe(100);
  });

  it('decodes track resistance back', () => {
    const d = decodeTrackResistance(encodeTrackResistance(-7.25, 0.005));
    expect(d.gradePct).toBeCloseTo(-7.25, 5);
    expect(d.crr).toBeCloseTo(0.005, 6);
  });
});

describe('trainer detection order (SPEC §4.1)', () => {
  const none = { ftms: false, fec: false, cps: false, wahooChar: false };
  it('prefers FTMS, then FE-C, then Wahoo legacy, and keeps the others as a fallback', () => {
    expect(trainerKinds({ ftms: true, fec: true, cps: true, wahooChar: true })).toEqual([
      'ftms',
      'fec',
      'wahoo-legacy',
      'readonly',
    ]);
    expect(trainerKinds({ ...none, fec: true, cps: true, wahooChar: true })[0]).toBe('fec');
    expect(trainerKinds({ ...none, cps: true, wahooChar: true })[0]).toBe('wahoo-legacy');
    expect(trainerKinds({ ...none, cps: true })).toEqual(['readonly']);
    expect(trainerKinds({ ...none, kinetic: true })).toEqual(['kinetic']);
    expect(trainerKinds(none)).toEqual([]);
  });
});
