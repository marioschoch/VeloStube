import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UUID } from '@/ble/uuids';
import { hub } from '@/devices/hub';
import { encodeCsc } from '@/devices/csc/protocol';
import { encodeCyclingPower } from '@/devices/cps/protocol';
import { FakeDevice } from '@/devices/sim/fakeGatt';
import { SimTrainerDevice } from '@/devices/sim/SimTrainerDevice';
import { VirtualShifter } from '@/trainer/virtualShifting';
import { RideSession } from '@/ride/session';
import { FlatCourse } from '@/routes/course';
import { useDevices } from '@/store/devices';
import { useSettings } from '@/store/settings';

beforeEach(async () => {
  await useSettings.getState().update({ powerSource: 'trainer', trainerControl: 'auto', riderWeightKg: 75 });
  vi.useFakeTimers({
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });
});
afterEach(async () => {
  for (const r of ['trainer', 'power', 'cadence', 'speed'] as const) await run(hub.detach(r));
  vi.useRealTimers();
});

async function run<T>(p: Promise<T>): Promise<T> {
  let done = false;
  const q = p.finally(() => (done = true));
  q.catch(() => undefined);
  for (let t = 0; t < 60_000 && !done; t += 20) await vi.advanceTimersByTimeAsync(20);
  return q;
}

function trainer(protocol: 'ftms' | 'ftms-level' | 'ftms-erg' = 'ftms', cadenceRpm = 90) {
  const dev = new SimTrainerDevice('t', 'SIM', { protocol });
  dev.riderOverride = { mode: 'cadence', powerW: 200, cadenceRpm, coasting: false };
  return dev;
}

function meter() {
  const dev = new FakeDevice('pm', 'METER');
  const c = dev.addService(UUID.CPS).addChar(UUID.CPS_MEASUREMENT, { props: { notify: true } });
  return { dev, push: (powerW: number) => c.push(encodeCyclingPower({ powerW })) };
}

describe('live values from several devices', () => {
  it('takes the power from the trainer or the power meter, as chosen', async () => {
    const t = trainer();
    const m = meter();
    await run(hub.attach('trainer', t));
    await run(hub.attach('power', m.dev));
    hub.controller.setErg(200);
    await vi.advanceTimersByTimeAsync(8000);
    m.push(230);
    expect(hub.live().powerW).toBeCloseTo(200, -1);
    await useSettings.getState().update({ powerSource: 'meter' });
    expect(hub.live().powerW).toBe(230);
    await vi.advanceTimersByTimeAsync(4000); // the meter falls silent
    expect(hub.live().powerW).toBeCloseTo(200, -1);
  });

  it('a speed sensor is enough for a trainer without electronics', async () => {
    const dev = new FakeDevice('s', 'SPEED');
    const c = dev.addService(UUID.CSC).addChar(UUID.CSC_MEASUREMENT, { props: { notify: true } });
    await run(hub.attach('speed', dev));
    for (let i = 0; i < 4; i++) {
      c.push(encodeCsc({ wheelRevs: i * 4, lastWheelEventTime: i * 1024 })); // 30.3 km/h
      await vi.advanceTimersByTimeAsync(1000);
    }
    const l = hub.live();
    expect(l.speedKmh).toBeCloseTo(30.3, 0);
    expect(l.powerW).toBeGreaterThan(150);
    expect(l.powerEstimated).toBe(true);
  });

  it('explains a device that is no trainer, and frees it again', async () => {
    const dev = new FakeDevice('b', 'HEADPHONES');
    dev.addService(UUID.BAS);
    await expect(run(hub.attach('trainer', dev))).rejects.toThrow();
    expect(useDevices.getState().trainer.state).toBe('error');
    expect(useDevices.getState().trainer.error).toMatch(/Trainer/);
    expect(dev.gatt.connected).toBe(false);
  });
});

describe('virtual gears on every kind of trainer', () => {
  it.each(['ftms', 'ftms-erg', 'ftms-level'] as const)('%s: a harder gear takes more power', async (p) => {
    const dev = trainer(p, 80);
    await run(hub.attach('trainer', dev));
    const vs = new VirtualShifter();
    const s = new RideSession({
      course: new FlatCourse(),
      mode: 'vs',
      vs,
      manualClock: true,
    } as ConstructorParameters<typeof RideSession>[0]);
    s.start(performance.now());
    const ride = async (sec: number) => {
      for (let i = 0; i < sec * 20; i++) {
        await vi.advanceTimersByTimeAsync(50);
        s.tick(performance.now());
      }
      return dev.power;
    };
    const easy = await ride(25);
    for (let i = 0; i < 4; i++) vs.shift(1);
    const hard = await ride(25);
    expect(easy).toBeGreaterThan(20);
    expect(hard).toBeGreaterThan(easy * 1.2);
  });

  it('a trainer that pretends to do slopes can be driven by power instead', async () => {
    const dev = trainer();
    await run(hub.attach('trainer', dev));
    hub.controller.setSim({ gradePct: 3, crr: 0.004, cwKgPerM: 0.2, windMps: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(dev.mode).toBe('sim');
    await useSettings.getState().update({ trainerControl: 'erg' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(dev.mode).toBe('erg');
    expect(dev.ergTarget).toBeGreaterThan(100);
  });
});
