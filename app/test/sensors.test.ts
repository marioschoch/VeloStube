import { describe, expect, it } from 'vitest';
import { asView, fromHex, toHex } from '@/ble/bytes';
import { CrankCadence, encodeCyclingPower, parseCyclingPower } from '@/devices/cps/protocol';
import { encodeHeartRate, parseHeartRate } from '@/devices/hr/protocol';

const dv = (hex: string) => asView(fromHex(hex));

describe('Cycling Power Measurement (0x2A63)', () => {
  it('parses crank revolution data (flag bit5)', () => {
    const m = parseCyclingPower(dv('20 00 fa 00 10 00 00 04'));
    expect(m.powerW).toBe(250);
    expect(m.crankRevs).toBe(16);
    expect(m.lastCrankEventTime).toBe(1024);
  });

  it('skips wheel data (bit4) before crank data', () => {
    const m = parseCyclingPower(dv('30 00 c8 00 e8 03 00 00 00 08 11 00 00 08'));
    expect(m.powerW).toBe(200);
    expect(m.wheelRevs).toBe(1000);
    expect(m.lastWheelEventTime).toBe(2048);
    expect(m.crankRevs).toBe(17);
    expect(m.lastCrankEventTime).toBe(2048);
  });

  it('handles pedal balance + accumulated torque offsets', () => {
    // bits 0, 2, 5: balance (1 B), torque (2 B), crank (4 B)
    const m = parseCyclingPower(dv('25 00 2c 01 64 40 00 05 00 00 02'));
    expect(m.powerW).toBe(300);
    expect(m.pedalBalancePct).toBe(50);
    expect(m.accumulatedTorqueNm).toBe(2);
    expect(m.crankRevs).toBe(5);
    expect(m.lastCrankEventTime).toBe(512);
  });

  it('encoder matches the parser', () => {
    expect(toHex(encodeCyclingPower({ powerW: 250, crankRevs: 16, lastCrankEventTime: 1024 }))).toBe(
      '20 00 fa 00 10 00 00 04',
    );
  });
});

describe('CrankCadence', () => {
  it('computes rpm from deltas', () => {
    const c = new CrankCadence();
    c.update(100, 1024, 0);
    // one revolution in 1024*60/90 ticks → 90 rpm
    expect(c.update(101, 1024 + Math.round((1024 * 60) / 90), 700)).toBeCloseTo(90, 0);
  });

  it('handles uint16 wraparound of revs and event time', () => {
    const c = new CrankCadence();
    c.update(65535, 65000, 0);
    const rpm = c.update(0, (65000 + 683) % 65536, 700);
    expect(rpm).toBeCloseTo(89.96, 1);
  });

  it('decays to 0 when no new crank event for 3 s', () => {
    const c = new CrankCadence();
    c.update(10, 0, 0);
    c.update(11, 683, 700);
    expect(c.update(11, 683, 2000)).toBeGreaterThan(80); // repeated packet, < 3 s
    expect(c.update(11, 683, 3800)).toBe(0); // > 3 s since last change
    expect(c.current(5000)).toBe(0);
  });
});

describe('Heart Rate Measurement (0x2A37)', () => {
  it('parses uint8 HR (golden vector 06 8e → 142)', () => {
    const m = parseHeartRate(dv('06 8e'));
    expect(m.bpm).toBe(142);
    expect(m.contact).toBe(true);
  });

  it('parses uint16 HR when flag bit0 is set', () => {
    expect(parseHeartRate(dv('01 2c 01')).bpm).toBe(300);
  });

  it('parses RR intervals', () => {
    const m = parseHeartRate(dv('10 48 00 04'));
    expect(m.bpm).toBe(72);
    expect(m.rrIntervalsMs[0]).toBeCloseTo(1000, 5);
  });

  it('encodes', () => {
    expect(toHex(encodeHeartRate(142))).toBe('00 8e');
  });
});
