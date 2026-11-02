import { describe, expect, it } from 'vitest';
import { asView, fromHex, toHex } from '@/ble/bytes';
import {
  decodeControlCommand,
  encodeIndoorBikeData,
  encodeRequestControl,
  encodeSetTargetPower,
  encodeSimParams,
  parseControlResponse,
  parseFeature,
  parseIndoorBikeData,
  parsePowerRange,
  parseStatus,
} from '@/devices/ftms/protocol';

const dv = (hex: string) => asView(fromHex(hex));

describe('FTMS Indoor Bike Data (0x2AD2)', () => {
  it('parses speed + cadence + power (typical KICKR packet, flags 0x0044)', () => {
    // flags 0x0044: bit0=0 → speed present, bit2 cadence, bit6 power
    const d = parseIndoorBikeData(dv('44 00 b8 0b b4 00 fa 00'));
    expect(d.speedKmh).toBeCloseTo(30.0, 5);
    expect(d.cadenceRpm).toBe(90);
    expect(d.powerW).toBe(250);
  });

  it('treats bit0 ("More Data") as inverted: set → no speed field', () => {
    const d = parseIndoorBikeData(dv('41 00 fa 00'));
    expect(d.speedKmh).toBeUndefined();
    expect(d.powerW).toBe(250);
  });

  it('parses uint24 distance, signed power and heart rate', () => {
    // flags 0x0250: speed (bit0=0), distance (4), power (6), heart rate (9)
    const d = parseIndoorBikeData(dv('50 02 d0 07 40 e2 01 fb ff 96'));
    expect(d.speedKmh).toBeCloseTo(20, 5);
    expect(d.totalDistanceM).toBe(123456);
    expect(d.powerW).toBe(-5);
    expect(d.heartRateBpm).toBe(150);
  });

  it('walks all optional fields in spec order', () => {
    // flags: 0x1FFE = bits 1..12 set, bit0 = 0 (speed present)
    const hex =
      'fe 1f' + // flags
      ' e8 03' + // speed 10.00
      ' d0 07' + // avg speed 20.00
      ' a0 00' + // cadence 80
      ' 96 00' + // avg cadence 75
      ' 10 27 00' + // distance 10000
      ' 05 00' + // resistance 5
      ' c8 00' + // power 200
      ' b4 00' + // avg power 180
      ' 64 00 2c 01 05' + // energy 100 kcal, 300 kcal/h, 5 kcal/min
      ' 8c' + // HR 140
      ' 32' + // MET 5.0
      ' 3c 00' + // elapsed 60 s
      ' 78 00'; // remaining 120 s
    const d = parseIndoorBikeData(dv(hex));
    expect(d).toMatchObject({
      speedKmh: 10,
      avgSpeedKmh: 20,
      cadenceRpm: 80,
      avgCadenceRpm: 75,
      totalDistanceM: 10000,
      resistanceLevel: 5,
      powerW: 200,
      avgPowerW: 180,
      totalEnergyKcal: 100,
      energyPerHourKcal: 300,
      energyPerMinuteKcal: 5,
      heartRateBpm: 140,
      elapsedTimeS: 60,
      remainingTimeS: 120,
    });
    expect(d.met).toBeCloseTo(5, 5);
  });

  it('does not throw on truncated packets', () => {
    const d = parseIndoorBikeData(dv('44 00 b8 0b b4'));
    expect(d.speedKmh).toBeCloseTo(30, 5);
    expect(d.cadenceRpm).toBeUndefined();
  });

  it('encoder round-trips through the parser', () => {
    const bytes = encodeIndoorBikeData({ speedKmh: 32.5, cadenceRpm: 92.5, powerW: 287 });
    expect(toHex(bytes)).toBe('44 00 b2 0c b9 00 1f 01');
    expect(parseIndoorBikeData(asView(bytes))).toMatchObject({
      speedKmh: 32.5,
      cadenceRpm: 92.5,
      powerW: 287,
    });
  });
});

describe('FTMS Control Point (0x2AD9)', () => {
  it('encodes Request Control', () => {
    expect(toHex(encodeRequestControl())).toBe('00');
  });

  it('encodes Set Target Power (sint16 W)', () => {
    expect(toHex(encodeSetTargetPower(200))).toBe('05 c8 00');
    expect(toHex(encodeSetTargetPower(1000))).toBe('05 e8 03');
  });

  it('encodes Set Indoor Bike Simulation Parameters', () => {
    // wind 0, grade 4.5 % (450), crr 0.004 (40), cw 0.51 (51)
    expect(toHex(encodeSimParams({ windMps: 0, gradePct: 4.5, crr: 0.004, cwKgPerM: 0.51 }))).toBe(
      '11 00 00 c2 01 28 33',
    );
    // wind 1.5 m/s (1500), grade −2.5 % (−250 → 0xff06)
    expect(toHex(encodeSimParams({ windMps: 1.5, gradePct: -2.5, crr: 0.004, cwKgPerM: 0.51 }))).toBe(
      '11 dc 05 06 ff 28 33',
    );
  });

  it('decodes commands (simulator side)', () => {
    expect(decodeControlCommand(dv('05 c8 00'))).toEqual({ op: 'setTargetPower', watts: 200 });
    const c = decodeControlCommand(dv('11 dc 05 06 ff 28 33'));
    expect(c.op).toBe('setSim');
    if (c.op === 'setSim') {
      expect(c.params.gradePct).toBeCloseTo(-2.5, 5);
      expect(c.params.windMps).toBeCloseTo(1.5, 5);
      expect(c.params.crr).toBeCloseTo(0.004, 6);
      expect(c.params.cwKgPerM).toBeCloseTo(0.51, 6);
    }
  });

  it('parses responses, including "control not permitted"', () => {
    expect(parseControlResponse(dv('80 05 01'))).toEqual({ requestOp: 5, result: 1, ok: true });
    expect(parseControlResponse(dv('80 05 05'))).toEqual({ requestOp: 5, result: 5, ok: false });
    expect(parseControlResponse(dv('05 c8 00'))).toBeNull();
  });
});

describe('FTMS feature / range / status', () => {
  it('reads target-setting bits for power (3) and simulation (13)', () => {
    // machine: cadence (1), power (14) → 0x00004002; target: power (3) + sim (13) → 0x00002008
    const f = parseFeature(dv('02 40 00 00 08 20 00 00'));
    expect(f.powerTarget).toBe(true);
    expect(f.simulation).toBe(true);
    expect(f.cadenceReported).toBe(true);
    expect(f.powerReported).toBe(true);
    expect(f.resistanceTarget).toBe(false);
  });

  it('reads supported power range', () => {
    expect(parsePowerRange(dv('00 00 d0 07 01 00'))).toEqual({ min: 0, max: 2000, increment: 1 });
  });

  it('parses status codes', () => {
    expect(parseStatus(dv('ff'))).toEqual({ kind: 'controlPermissionLost' });
    expect(parseStatus(dv('08 c8 00'))).toEqual({ kind: 'targetPowerChanged', watts: 200 });
  });
});
