import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runGatt } from '@/ble/gattQueue';
import { basicOptions, requestOptionsFor } from '@/ble/transport';
import { UUID } from '@/ble/uuids';
import { toHex } from '@/ble/bytes';
import { connectTrainer, NotATrainerError } from '@/devices/detect';
import { encodeCyclingPower } from '@/devices/cps/protocol';
import { encodeCsc, parseCsc, WheelSpeed } from '@/devices/csc/protocol';
import { encodeFeature, encodeIndoorBikeData } from '@/devices/ftms/protocol';
import { FakeDevice } from '@/devices/sim/fakeGatt';
import { SimTrainerDevice, type SimTrainerConfig } from '@/devices/sim/SimTrainerDevice';
import { encodeEliteLevel, encodeElitePower, encodeEliteSim } from '@/devices/brands/EliteTrainer';
import {
  kineticDecode,
  kineticEncode,
  kineticErg,
  kineticSim,
  parseKineticPower,
} from '@/devices/brands/KineticTrainer';
import { encodeCycleOpsPower } from '@/devices/brands/CycleOpsTrainer';
import { bkoolPage } from '@/devices/brands/BkoolTrainer';
import { echelonFrame, echelonPower } from '@/devices/brands/EchelonBike';
import { encodeTargetPower } from '@/devices/fec/protocol';
import { estimatePowerW } from '@/devices/virtualPower';
import { TrainerController } from '@/trainer/controller';
import { pickWay } from '@/trainer/ways';
import { powerForSim } from '@/trainer/translate';
import type { AnyTrainer } from '@/trainer/types';

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });
});
afterEach(() => void vi.useRealTimers());

/** Let a promise finish while fake time runs. */
async function settle<T>(p: Promise<T>, maxMs = 60_000): Promise<T> {
  let done = false;
  const q = p.finally(() => (done = true));
  q.catch(() => undefined);
  for (let t = 0; t < maxMs && !done; t += 20) await vi.advanceTimersByTimeAsync(20);
  if (!done) throw new Error('did not settle');
  return q;
}

const rider = (cadenceRpm: number, powerW = 200, mode: 'cadence' | 'power' = 'cadence') => ({
  mode,
  powerW,
  cadenceRpm,
  coasting: false,
});

async function setup(cfg: Partial<SimTrainerConfig>, cadence = 90) {
  const dev = new SimTrainerDevice('t', 'SIM', cfg);
  dev.riderOverride = rider(cadence);
  const t = await settle(connectTrainer(dev));
  const c = new TrainerController();
  c.massKg = 84;
  c.attach(t);
  return { dev, t, c };
}

describe('GATT queue', () => {
  it('runs operations of one device one after the other', async () => {
    const dev = new FakeDevice('x', 'x');
    dev.strictOpMs = 30;
    const svc = dev.addService(UUID.BAS);
    svc.addChar(UUID.BATTERY_LEVEL, { props: { read: true }, onRead: () => Uint8Array.of(50) });
    await settle(dev.gatt.connect());
    const ch = await svc.getCharacteristic(UUID.BATTERY_LEVEL);
    const raw = Promise.allSettled([ch.readValue(), ch.readValue()]);
    expect((await settle(raw)).map((r) => r.status)).toContain('rejected'); // what Chrome does
    const queued = Promise.all([1, 2, 3].map(() => runGatt(dev, () => ch.readValue())));
    expect(await settle(queued)).toHaveLength(3);
  });

  it('a complete trainer connects and takes commands on a device that refuses overlapping operations', async () => {
    const dev = new SimTrainerDevice('t', 'SIM');
    dev.strictOpMs = 20;
    dev.riderOverride = rider(90);
    const t = await settle(connectTrainer(dev));
    expect(t.kind).toBe('ftms');
    void t.setErg(180);
    await vi.advanceTimersByTimeAsync(3000);
    expect(dev.ergTarget).toBe(180);
  });
});

describe('connecting', () => {
  it('tries again when the first connection fails', async () => {
    const dev = new SimTrainerDevice('t', 'SIM');
    dev.failConnects = 2;
    expect((await settle(connectTrainer(dev))).connected).toBe(true);
  });

  it('looks again when the link drops while it finds out what the device is', async () => {
    const dev = new SimTrainerDevice('t', 'SIM');
    dev.strictOpMs = 50;
    setTimeout(() => dev.simulateDisconnect(), 120);
    const t = await settle(connectTrainer(dev));
    expect(t.kind).toBe('ftms');
    expect(t.connected).toBe(true);
  });

  it('falls back to the next protocol when FTMS is there but unusable', async () => {
    const dev = new SimTrainerDevice('t', 'SIM', { protocol: 'fec' });
    dev.addService(UUID.FTMS); // empty service, as some firmwares have
    const t = await settle(connectTrainer(dev));
    expect(t.kind).toBe('fec');
    expect(t.caps.erg).toBe(true);
  });

  it('connects to a power meter or sensor as a data source without a brake', async () => {
    const dev = new FakeDevice('p', 'POWER');
    const meas = dev.addService(UUID.CPS).addChar(UUID.CPS_MEASUREMENT, { props: { notify: true } });
    const t = await settle(connectTrainer(dev));
    expect(t.kind).toBe('readonly');
    let w = 0;
    t.onData((d) => (w = d.powerW ?? w));
    meas.push(encodeCyclingPower({ powerW: 210, crankRevs: 1, lastCrankEventTime: 0 }));
    expect(w).toBe(210);
  });

  it('says so when a device is no trainer', async () => {
    const dev = new FakeDevice('b', 'HEADPHONES');
    dev.addService(UUID.BAS);
    await expect(settle(connectTrainer(dev))).rejects.toBeInstanceOf(NotATrainerError);
  });

  it('takes the power from the power service when the bike data has none', async () => {
    const dev = new FakeDevice('b', 'BIKE');
    const ftms = dev.addService(UUID.FTMS);
    const ibd = ftms.addChar(UUID.FTMS_INDOOR_BIKE_DATA, { props: { notify: true } });
    ftms.addChar(UUID.FTMS_FEATURE, {
      props: { read: true },
      onRead: () => encodeFeature({ machine: 0, target: 0 }),
    });
    const cps = dev.addService(UUID.CPS).addChar(UUID.CPS_MEASUREMENT, { props: { notify: true } });
    const t = await settle(connectTrainer(dev));
    let last = {};
    t.onData((d) => (last = d));
    await vi.advanceTimersByTimeAsync(3100); // the bike's own protocol gets a head start
    cps.push(encodeCyclingPower({ powerW: 190, crankRevs: 1, lastCrankEventTime: 0 }));
    ibd.push(encodeIndoorBikeData({ speedKmh: 25, cadenceRpm: 80 }));
    expect(last).toMatchObject({ powerW: 190, speedKmh: 25, cadenceRpm: 80 });
  });
});

describe('conversion: every trainer can do workouts and hills', () => {
  it('chooses the most direct way the brake knows', () => {
    const all = { erg: true, sim: true, level: true };
    expect(pickWay('erg', all)).toBe('erg');
    expect(pickWay('sim', all)).toBe('sim');
    expect(pickWay('sim', { erg: true, sim: false })).toBe('erg');
    expect(pickWay('erg', { erg: false, sim: true })).toBe('sim');
    expect(pickWay('sim', { erg: false, sim: false, level: true })).toBe('level');
    expect(pickWay('erg', { erg: false, sim: false })).toBeNull();
    expect(pickWay('sim', all, 'erg')).toBe('erg');
    expect(pickWay('sim', { erg: false, sim: true }, 'erg')).toBe('sim'); // a wish it can't fulfil
  });

  it.each(['ftms-sim', 'ftms-level'] as const)('%s holds a target power', async (protocol) => {
    const { dev, c } = await setup({ protocol });
    for (const watts of [150, 250]) {
      c.setErg(watts);
      await vi.advanceTimersByTimeAsync(40_000);
      expect(Math.abs(dev.power - watts) / watts).toBeLessThan(0.1); // 32 steps are coarse
    }
    expect(dev.commands.some((x) => x.cmd.op === 'setTargetPower')).toBe(false);
    // No hunting once it has settled.
    const seen: number[] = [];
    for (let i = 0; i < 20; i++) {
      await vi.advanceTimersByTimeAsync(1000);
      seen.push(dev.power);
    }
    expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(25);
  });

  it.each(['ftms-sim', 'ftms-level'] as const)(
    '%s keeps the power when the cadence changes',
    async (protocol) => {
      const { dev, c } = await setup({ protocol });
      c.setErg(200);
      await vi.advanceTimersByTimeAsync(40_000);
      dev.riderOverride = rider(70);
      await vi.advanceTimersByTimeAsync(40_000);
      expect(Math.abs(dev.power - 200) / 200).toBeLessThan(0.1);
    },
  );

  it('an ERG-only trainer gets a hill as the power that hill takes', async () => {
    const { dev, c } = await setup({ protocol: 'ftms-erg' }, 80);
    const hill = { gradePct: 5, crr: 0.004, cwKgPerM: 0.2, windMps: 0 };
    c.setSim({ ...hill, gradePct: 0 });
    await vi.advanceTimersByTimeAsync(10_000);
    const flat = dev.power;
    c.setSim(hill);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(dev.power).toBeGreaterThan(flat * 2);
    expect(Math.abs(dev.power - powerForSim(hill, 84, dev.speedMps)) / dev.power).toBeLessThan(0.1);
    expect(c.prefersPower).toBe(true);
  });

  it('a spin bike gets harder uphill and easier downhill, at a power one can ride', async () => {
    const { dev, c } = await setup({ protocol: 'ftms-level' }, 80);
    const at = async (gradePct: number) => {
      c.setSim({ gradePct, crr: 0.004, cwKgPerM: 0.2, windMps: 0 });
      await vi.advanceTimersByTimeAsync(40_000);
      return dev.power;
    };
    const down = await at(-4);
    const flat = await at(0);
    const up = await at(5);
    expect(down).toBeLessThan(flat);
    expect(up).toBeGreaterThan(flat * 2);
    expect(flat).toBeGreaterThan(40);
    expect(flat).toBeLessThan(150);
  });

  it('never makes a wall: standing still the brake goes light', async () => {
    const { dev, c } = await setup({ protocol: 'ftms-level' });
    c.setErg(350);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(dev.level).toBeGreaterThan(0.35);
    dev.riderOverride = rider(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(dev.level).toBeLessThanOrEqual(0.3);
  });

  it('stays within the power range of the trainer', async () => {
    const sent: number[] = [];
    const t = {
      caps: { erg: true, sim: true, powerRange: [50, 400] },
      connected: true,
      onConnectionChange: () => () => {},
      onData: () => () => {},
      setErg: async (w: number) => void sent.push(w),
    } as unknown as AnyTrainer;
    const c = new TrainerController();
    c.attach(t);
    c.setErg(900);
    c.setErg(10);
    expect(sent).toEqual([400, 50]);
  });

  it('learns from a refusal: a trainer that reports no features but rejects commands', async () => {
    const { dev, t, c } = await setup({ protocol: 'ftms-none' });
    expect(t.caps.erg).toBe(true); // it says nothing, so the app tries
    c.setErg(150);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.caps).toMatchObject({ erg: false, sim: false, level: false });
    const n = dev.commands.length;
    c.setErg(200);
    await vi.advanceTimersByTimeAsync(5000);
    expect(dev.commands.length).toBe(n);
  });

  it('applies the last command again after a reconnect', async () => {
    const { dev, t, c } = await setup({ protocol: 'ftms-level' });
    c.setErg(200);
    await vi.advanceTimersByTimeAsync(20_000);
    dev.simulateDisconnect();
    dev.level = 0;
    await settle(t.connect());
    await vi.advanceTimersByTimeAsync(5000);
    expect(dev.level).toBeGreaterThan(0.05);
  });
});

describe('speed and cadence', () => {
  it('CSC packets round trip, wheel and crank', () => {
    const m = { wheelRevs: 70000, lastWheelEventTime: 1024, crankRevs: 12, lastCrankEventTime: 65535 };
    const b = encodeCsc(m);
    expect(b).toHaveLength(11);
    expect(parseCsc(new DataView(b.buffer))).toEqual(m);
    expect(parseCsc(new DataView(Uint8Array.of(3, 1).buffer))).toEqual({});
  });

  it('speed from the wheel, over a timer wrap, and zero after a stop', () => {
    const w = new WheelSpeed(1024, 2.105);
    w.update(100, 65000, 0);
    const kmh = w.update(104, (65000 + 1024) & 0xffff, 1000); // 4 turns in 1 s
    expect(kmh).toBeCloseTo(4 * 2.105 * 3.6, 3);
    expect(w.update(104, 488, 5000)).toBe(0);
  });

  it('estimates the power of a trainer without electronics', () => {
    expect(estimatePowerW(0)).toBe(0);
    expect(estimatePowerW(32.19)).toBeCloseTo(262, -1); // 20 mph on the published curve
  });
});

describe('brand protocols (from descriptions, PROTOCOLS.md §11)', () => {
  const sim = { gradePct: 5, crr: 0.004, cwKgPerM: 0.51, windMps: 0 };

  it('Elite', () => {
    expect(toHex(encodeElitePower(250))).toBe('00 fa 00');
    expect(toHex(encodeEliteLevel(0.5))).toBe('01 64');
    expect(toHex(encodeEliteSim(sim))).toBe('02 14 50 50 33 7f 64');
  });

  it('CycleOps', () => expect(toHex(encodeCycleOpsPower(300))).toBe('00 10 01 2c 01 00 00 00 00 00'));

  it('Bkool takes FE-C pages with its own second byte', () => {
    const p = bkoolPage(encodeTargetPower(200));
    expect(p[0]).toBe(49);
    expect(p[1]).toBe(0x25);
    expect((p[6]! | (p[7]! << 8)) / 4).toBe(200);
  });

  it('Kinetic packets decode to what was encoded, for every nonce', () => {
    for (const payload of [kineticErg(275), kineticSim(84, sim)])
      for (let n = 0; n < 256; n++)
        expect([...kineticDecode(kineticEncode(payload, n))]).toEqual(payload.map((b) => b & 0xff));
    expect(kineticErg(275)).toEqual([0, 0, 1, 19]);
  });

  it('Kinetic power packet', () => {
    const d = new Array<number>(17).fill(0);
    d[3] = 0;
    d[4] = 222; // W
    d[12] = 91; // rpm
    d[15] = 0x75;
    d[16] = 0x30; // 30000 → 30 km/h
    expect(parseKineticPower(kineticEncode(d, 7))).toEqual({ powerW: 222, cadenceRpm: 91, speedKmh: 30 });
  });

  it('Echelon', () => {
    expect(toHex(echelonFrame(0xb1, [12]))).toBe('f0 b1 01 0c ae');
    expect(echelonPower(10, 80)).toBeGreaterThan(echelonPower(5, 80));
    expect(echelonPower(10, 0)).toBe(0);
  });

  it.each([
    ['elite', UUID.ELITE, UUID.ELITE_CONTROL],
    ['cycleops', UUID.CYCLEOPS, UUID.CYCLEOPS_CONTROL],
    ['bkool', UUID.BKOOL, UUID.BKOOL_CONTROL],
  ])('%s: detected, connected, and gets a workout and a hill', async (kind, service, char) => {
    const dev = new FakeDevice('b', 'BRAND');
    dev.addService(service).addChar(char, { props: { write: true, notify: true } });
    const t = await settle(connectTrainer(dev));
    expect(t.kind).toBe(kind);
    expect(t.experimental).toBe(true);
    const c = new TrainerController();
    c.attach(t);
    await vi.advanceTimersByTimeAsync(4000);
    let before = dev.writes.length;
    c.setErg(200);
    await vi.advanceTimersByTimeAsync(4000);
    expect(dev.writes.length).toBeGreaterThan(before);
    before = dev.writes.length;
    c.setSim(sim);
    await vi.advanceTimersByTimeAsync(4000);
    expect(dev.writes.length).toBeGreaterThan(before);
  });
});

describe('device chooser', () => {
  it('lists every known trainer service and has a mode without filters', () => {
    const o = requestOptionsFor('trainer') as { filters: BluetoothLEScanFilter[] };
    const s = o.filters.flatMap((f) => f.services ?? []);
    for (const u of [UUID.FTMS, UUID.FEC, UUID.CPS, UUID.ELITE, UUID.KINETIC, UUID.BKOOL])
      expect(s).toContain(u);
    expect(requestOptionsFor('trainer', { all: true })).toMatchObject({ acceptAllDevices: true });
  });

  it('has a plain version for browsers that do not know manufacturer filters', () => {
    const o = basicOptions(requestOptionsFor('click'));
    expect(JSON.stringify(o)).not.toMatch(/manufacturerData/i);
    expect((o as { filters: unknown[] }).filters.length).toBeGreaterThan(0);
  });
});
