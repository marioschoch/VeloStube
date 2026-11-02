import { afterEach, describe, expect, it } from 'vitest';
import { FtmsTrainer } from '@/devices/ftms/FtmsTrainer';
import { WahooLegacyTrainer } from '@/devices/wahoo/WahooLegacyTrainer';
import { createTrainer } from '@/devices/detect';
import { SimTrainerDevice } from '@/devices/sim/SimTrainerDevice';
import { FakeDevice } from '@/devices/sim/fakeGatt';
import { UUID } from '@/ble/uuids';
import { TrainerController } from '@/trainer/controller';
import { DeviceHub } from '@/devices/hub';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, timeoutMs = 4000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('timeout waiting for condition');
    await wait(10);
  }
}

const devices: SimTrainerDevice[] = [];
function sim(cfg: ConstructorParameters<typeof SimTrainerDevice>[2] = {}) {
  const d = new SimTrainerDevice(`sim-${devices.length}`, 'SIM', { notifyMs: 50, tickMs: 10, ...cfg });
  devices.push(d);
  return d;
}

afterEach(() => {
  for (const d of devices.splice(0)) d.gatt.disconnect();
});

describe('FTMS trainer against the simulated trainer (real bytes end-to-end)', () => {
  it('detects FTMS, requests control first, and follows ERG with ~1 s lag', async () => {
    const dev = sim();
    dev.riderOverride = { mode: 'power', powerW: 150, cadenceRpm: 90, coasting: false };
    const t = await createTrainer(dev);
    expect(t).toBeInstanceOf(FtmsTrainer);
    let last = 0;
    t.onData((d) => (last = d.powerW ?? last));
    await t.connect();
    expect(t.caps).toMatchObject({ erg: true, sim: true, powerRange: [0, 2000] });
    expect(dev.commands[0]?.cmd.op).toBe('requestControl');

    await t.setErg(250);
    expect(dev.mode).toBe('erg');
    expect(dev.ergTarget).toBe(250);
    await wait(1100); // ~1 τ
    expect(last).toBeGreaterThan(140);
    expect(last).toBeLessThan(240);
    await wait(2500);
    expect(last).toBeGreaterThan(240);
  });

  it('sends simulation parameters and the simulated load reacts to grade', async () => {
    const dev = sim({ tauSec: 0.1 });
    dev.riderOverride = { mode: 'cadence', powerW: 0, cadenceRpm: 90, coasting: false };
    const t = await createTrainer(dev);
    let p = 0;
    t.onData((d) => (p = d.powerW ?? p));
    await t.connect();
    await t.setSim({ gradePct: 0, crr: 0.004, cwKgPerM: 0.51, windMps: 0 });
    await wait(600);
    const flat = p;
    await t.setSim({ gradePct: 5, crr: 0.004, cwKgPerM: 0.51, windMps: 0 });
    await wait(600);
    expect(dev.sim.gradePct).toBeCloseTo(5, 2);
    expect(p).toBeGreaterThan(flat * 1.5);
  });

  it('re-requests control when the trainer answers "control not permitted"', async () => {
    const dev = sim();
    const t = (await createTrainer(dev)) as FtmsTrainer;
    await t.connect();
    dev.controlled = false; // e.g. another app (Garmin, Zwift) took control
    await t.setErg(180);
    expect(dev.ergTarget).toBe(180);
    const ops = dev.commands.map((c) => c.cmd.op);
    expect(ops.filter((o) => o === 'requestControl').length).toBeGreaterThanOrEqual(2);
  });

  it('falls back to Cycling Power crank data when Indoor Bike Data has no cadence', async () => {
    const dev = sim({ ibdCadence: false });
    dev.riderOverride = { mode: 'power', powerW: 200, cadenceRpm: 85, coasting: false };
    const t = await createTrainer(dev);
    let cad = 0;
    t.onData((d) => (cad = d.cadenceRpm ?? cad));
    await t.connect();
    await wait(4500);
    expect(cad).toBeGreaterThan(75);
    expect(cad).toBeLessThan(95);
  }, 10_000);

  it('hub reconnects after a dropped link and re-applies the ERG target', async () => {
    const dev = sim();
    dev.riderOverride = { mode: 'power', powerW: 150, cadenceRpm: 90, coasting: false };
    const hub = new DeviceHub();
    await hub.attach('trainer', dev);
    hub.controller.setErg(222);
    await until(() => dev.ergTarget === 222);
    dev.simulateDisconnect(300);
    expect(dev.controlled).toBe(false);
    dev.ergTarget = 0;
    await until(() => dev.gatt.connected && dev.ergTarget === 222, 6000);
    expect(dev.controlled).toBe(true);
    await hub.detach('trainer');
  }, 10_000);
});

describe('TrainerController', () => {
  it('only sends ERG on change', async () => {
    const dev = sim();
    const t = await createTrainer(dev);
    await t.connect();
    const c = new TrainerController();
    c.attach(t);
    c.setErg(200);
    c.setErg(200);
    c.setErg(200.2);
    expect(c.sent).toBe(1);
    c.setErg(210);
    expect(c.sent).toBe(2);
  });
});

describe('Wahoo legacy fallback', () => {
  it('is chosen when FTMS is absent and speaks the legacy opcodes', async () => {
    const dev = new FakeDevice('wahoo', 'KICKR old');
    const cps = dev.addService(UUID.CPS);
    const meas = cps.addChar(UUID.CPS_MEASUREMENT, { props: { notify: true } });
    const ctrl = cps.addChar(UUID.WAHOO_TRAINER, {
      props: { write: true, indicate: true },
      onWrite: (bytes) => {
        setTimeout(() => ctrl.push([0x01, bytes[0]!, 0x01, 0x00]), 5);
      },
    });
    const t = await createTrainer(dev);
    expect(t).toBeInstanceOf(WahooLegacyTrainer);
    await t.connect();
    await t.setErg(200);
    await t.setSim({ gradePct: 5, crr: 0.004, cwKgPerM: 0.51, windMps: 0 });
    await wait(50);
    const ops = dev.writes.map((w) => w.bytes[0]);
    expect(ops[0]).toBe(0x20); // unlock first
    expect(ops).toContain(0x42); // ERG
    expect(ops).toContain(0x43); // sim init
    expect(ops).toContain(0x46); // grade
    const grade = dev.writes.find((w) => w.bytes[0] === 0x46)!.bytes;
    expect([...grade]).toEqual([0x46, 0x66, 0x86]);
    meas.push([0x00, 0x00, 0xc8, 0x00]);
    dev.gatt.disconnect();
  });
});
