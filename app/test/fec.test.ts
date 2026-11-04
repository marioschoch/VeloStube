import { afterEach, describe, expect, it } from 'vitest';
import { fromHex, toHex } from '@/ble/bytes';
import {
  ANT_BROADCAST,
  decodeWindResistance,
  encodeCommandStatus,
  encodeTargetPower,
  encodeTrackResistance,
  encodeUserConfig,
  encodeGeneralPage,
  encodeTrainerPage,
  encodeWindResistance,
  frame,
  parsePage,
  unframe,
} from '@/devices/fec/protocol';
import { FecTrainer } from '@/devices/fec/FecTrainer';
import { createTrainer } from '@/devices/detect';
import { SimTrainerDevice, type SimTrainerConfig } from '@/devices/sim/SimTrainerDevice';
import { DeviceHub } from '@/devices/hub';
import { UUID } from '@/ble/uuids';
import { useSettings } from '@/store/settings';
import { G } from '@/physics/constants';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, timeoutMs = 4000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('timeout waiting for condition');
    await wait(10);
  }
}

const devices: SimTrainerDevice[] = [];
function tacx(cfg: Partial<SimTrainerConfig> = {}) {
  const d = new SimTrainerDevice(`tacx-${devices.length}`, 'SIM Tacx', {
    protocol: 'fec',
    notifyMs: 50,
    tickMs: 10,
    ...cfg,
  });
  devices.push(d);
  return d;
}

afterEach(() => {
  for (const d of devices.splice(0)) d.gatt.disconnect();
});

describe('FE-C pages (ANT+ FE-C profile)', () => {
  it('page 71 command status: last page, sequence, status', () => {
    const p = encodeCommandStatus(51, 7, 0);
    expect(toHex(p)).toBe('47 33 07 00 ff ff ff ff');
    expect(parsePage(p)).toEqual({ page: 71, lastCommandPage: 51, sequence: 7, status: 0 });
  });

  it('page 50 round-trip incl. negative wind (headwind −10 km/h → 117)', () => {
    const p = encodeWindResistance(0.4, -10, 0.5);
    expect(toHex(p)).toBe('32 ff ff ff ff 28 75 32');
    const d = decodeWindResistance(p);
    expect(d.cwKgPerM).toBeCloseTo(0.4, 5);
    expect(d.windKmh).toBe(-10);
    expect(d.draftingFactor).toBeCloseTo(0.5, 5);
  });

  it('page 25 marks invalid power (0xFFF) and cadence (0xFF) as absent', () => {
    const d = parsePage(fromHex('19 01 ff 00 00 ff 3f 30')) as Record<string, unknown>;
    expect(d.page).toBe(25);
    expect(d.powerW).toBeUndefined();
    expect(d.cadenceRpm).toBeUndefined();
    expect(d.trainerStatus).toBe(3);
  });

  it('page 25 carries 12-bit power (up to 4094 W) and accumulated power', () => {
    const p = encodeTrainerPage({ eventCount: 300, cadenceRpm: 101, accPower: 70000, powerW: 1234 });
    const d = parsePage(p) as {
      eventCount: number;
      cadenceRpm: number;
      powerW: number;
      accumulatedPowerW: number;
    };
    expect(d.eventCount).toBe(300 & 0xff);
    expect(d.cadenceRpm).toBe(101);
    expect(d.powerW).toBe(1234);
    expect(d.accumulatedPowerW).toBe(70000 & 0xffff);
  });

  it('page 16 rolls elapsed time (64 s) and distance (256 m) over, HR 0xFF = none', () => {
    const p = encodeGeneralPage({ elapsedS: 70, distanceM: 300, speedKmh: 36 });
    const d = parsePage(p) as { elapsedTimeS: number; distanceM: number; speedKmh: number; hrBpm?: number };
    expect(d.elapsedTimeS).toBeCloseTo(6, 5); // 280 quarter-seconds & 0xFF = 24 → 6 s
    expect(d.distanceM).toBe(44);
    expect(d.speedKmh).toBeCloseTo(36, 2);
    expect(d.hrBpm).toBeUndefined();
  });

  it('produces exactly the frames listed in HARDWARE_TESTS §11', () => {
    expect(toHex(frame(encodeTargetPower(150)))).toBe('a4 09 4f 05 31 ff ff ff ff ff 58 02 73');
    expect(toHex(frame(encodeTrackResistance(5, 0.004)))).toBe('a4 09 4f 05 33 ff ff ff ff 14 50 50 c0');
    expect(toHex(frame(encodeTrackResistance(0, 0.004)))).toBe('a4 09 4f 05 33 ff ff ff ff 20 4e 50 ea');
    expect(toHex(frame(encodeUserConfig(75, 9, 0.67)))).toBe('a4 09 4f 05 37 4c 1d ff 4f 0b 43 00 79');
  });

  it('flags a corrupted checksum and rejects non-ANT bytes', () => {
    const f = frame(encodeCommandStatus(49, 1), ANT_BROADCAST);
    expect(unframe(f)?.checksumOk).toBe(true);
    f[6] = f[6]! ^ 0x01;
    expect(unframe(f)?.checksumOk).toBe(false);
    expect(unframe(fromHex('00 09 4e 05'))).toBeNull();
    expect(unframe(fromHex('a4 09 4e 05 19'))).toBeNull(); // truncated
  });
});

describe('FE-C trainer against the simulated Tacx (real ANT frames end-to-end)', () => {
  it('is detected without FTMS, sends user config first, follows ERG and reports power/cadence/speed', async () => {
    const dev = tacx();
    dev.riderOverride = { mode: 'power', powerW: 150, cadenceRpm: 90, coasting: false };
    const t = await createTrainer(dev);
    expect(t).toBeInstanceOf(FecTrainer);
    expect(t.kind).toBe('fec');
    let last = { power: 0, cadence: 0, speed: 0 };
    t.onData((d) => {
      last = {
        power: d.powerW ?? last.power,
        cadence: d.cadenceRpm ?? last.cadence,
        speed: d.speedKmh ?? last.speed,
      };
    });
    await t.setUserConfig!({ riderKg: 70, bikeKg: 8.5, wheelCircumferenceM: 2.105 });
    await t.connect();
    await until(() => dev.userConfig !== null);
    expect(dev.commands[0]?.cmd.op).toBe('userConfig');
    expect(dev.userConfig!.riderKg).toBeCloseTo(70, 2);
    expect(dev.userConfig!.bikeKg).toBeCloseTo(8.5, 2);
    expect(dev.userConfig!.wheelDiameterM).toBeCloseTo(0.67, 2); // 2.105 m / π

    await t.setErg(250);
    await until(() => dev.ergTarget === 250);
    expect(dev.mode).toBe('erg');
    await until(() => last.power > 240, 6000);
    expect(last.cadence).toBeGreaterThan(80);
    expect(last.speed).toBeGreaterThan(20); // page 16 speed from the flywheel
  }, 10_000);

  it('SIM: page 51 grade/crr + page 50 cw only when it changes; load follows grade with rider+bike mass', async () => {
    const dev = tacx({ tauSec: 0.1 });
    dev.riderOverride = { mode: 'cadence', powerW: 0, cadenceRpm: 90, coasting: false };
    const t = (await createTrainer(dev)) as FecTrainer;
    let p = 0;
    t.onData((d) => (p = d.powerW ?? p));
    await t.setUserConfig({ riderKg: 75, bikeKg: 9, wheelCircumferenceM: 2.105 });
    await t.connect();
    await t.setSim({ gradePct: 0, crr: 0.004, cwKgPerM: 0.51, windMps: 0 });
    await until(() => dev.mode === 'sim');
    await wait(600);
    const flat = p;
    await t.setSim({ gradePct: 5, crr: 0.004, cwKgPerM: 0.51, windMps: 0 });
    await until(() => Math.abs(dev.sim.gradePct - 5) < 0.01);
    await wait(600);
    expect(dev.sim.crr).toBeCloseTo(0.004, 5);
    expect(dev.sim.cwKgPerM).toBeCloseTo(0.51, 5);
    expect(p).toBeGreaterThan(flat * 1.5);
    // The simulated Tacx uses rider + bike from page 55 as its model mass.
    expect(dev.modelMassKg).toBeCloseTo(84, 1);
    const v = dev.speedMps;
    const expected = dev.simForce(v) * v;
    expect(Math.abs(p - expected) / expected).toBeLessThan(0.1);
    expect(dev.simForce(10, { gradePct: 0, crr: 0, cwKgPerM: 0, windMps: 0 })).toBe(0);
    expect(dev.simForce(0, { gradePct: 100, crr: 0, cwKgPerM: 0, windMps: 0 })).toBeCloseTo(
      84 * G * Math.SQRT1_2,
      3,
    );

    const windPages = () => dev.writes.filter((w) => w.uuid === UUID.FEC_WRITE && w.bytes[4] === 50).length;
    expect(windPages()).toBe(1); // cw unchanged between the two setSim calls
    await t.setSim({ gradePct: 5, crr: 0.004, cwKgPerM: 0.3, windMps: 0 });
    await until(() => Math.abs(dev.sim.cwKgPerM - 0.3) < 0.005);
    expect(windPages()).toBe(2);
  }, 10_000);

  it('works with trainers that never send page 71 (queue releases on timeout, latest command wins)', async () => {
    const dev = tacx({ fecCommandStatus: false });
    const t = await createTrainer(dev);
    await t.connect();
    void t.setErg(150);
    void t.setErg(160);
    void t.setErg(170);
    await until(() => dev.ergTarget === 170, 3000);
    const ergs = dev.commands.filter((c) => c.cmd.op === 'setTargetPower');
    expect(ergs.length).toBeLessThanOrEqual(2); // coalesced: 150 may be in flight, 160 is dropped
  });

  it('ignores frames with a bad checksum (simulated trainer behaves like a real one)', async () => {
    const dev = tacx();
    const t = await createTrainer(dev);
    await t.connect();
    await until(() => dev.userConfig !== null); // page 55 goes out on connect
    const before = dev.commands.length;
    const f = frame(encodeCommandStatus(0, 0)); // any page
    f[12] = f[12]! ^ 0xff;
    const svc = await dev.gatt.getPrimaryService(UUID.FEC);
    const tx = await svc.getCharacteristic(UUID.FEC_WRITE);
    await tx.writeValueWithResponse(new Uint8Array(f));
    await wait(50);
    expect(dev.commands.length).toBe(before);
  });

  it('drops trainer notifications with a bad checksum instead of reporting garbage power', async () => {
    const dev = tacx({ autoTick: false });
    const t = await createTrainer(dev);
    const seen: number[] = [];
    t.onData((d) => d.powerW !== undefined && seen.push(d.powerW));
    await t.connect();
    const svc = await dev.gatt.getPrimaryService(UUID.FEC);
    const rx = (await svc.getCharacteristic(UUID.FEC_NOTIFY)) as unknown as { push(b: Uint8Array): void };
    const good = frame(
      encodeTrainerPage({ eventCount: 1, cadenceRpm: 90, accPower: 200, powerW: 200 }),
      ANT_BROADCAST,
    );
    const bad = new Uint8Array(good);
    bad[9] = 0x0f; // power LSB corrupted in transit → 15 W if accepted
    rx.push(bad);
    rx.push(good);
    expect(seen).toEqual([200]);
  });

  it('hub sends rider weight + the fixed bike, reconnects after a drop and re-applies ERG + user config', async () => {
    await useSettings.getState().update({ riderWeightKg: 68 });
    const dev = tacx();
    dev.riderOverride = { mode: 'power', powerW: 150, cadenceRpm: 90, coasting: false };
    const hub = new DeviceHub();
    await hub.attach('trainer', dev);
    await until(() => dev.userConfig !== null);
    expect(dev.userConfig!.riderKg).toBeCloseTo(68, 2);
    expect(dev.userConfig!.bikeKg).toBeCloseTo(7.2, 2);
    expect(dev.userConfig!.wheelDiameterM * Math.PI).toBeCloseTo(2.105, 1);

    hub.controller.setErg(205);
    await until(() => dev.ergTarget === 205);
    dev.simulateDisconnect(300);
    dev.ergTarget = 0;
    dev.userConfig = null;
    await until(() => dev.gatt.connected && dev.ergTarget === 205 && dev.userConfig !== null, 6000);

    // Changing the weight in settings while connected goes straight to the trainer.
    await useSettings.getState().update({ riderWeightKg: 72 });
    await until(() => Math.abs(dev.userConfig!.riderKg - 72) < 0.01);
    await hub.detach('trainer');
  }, 10_000);
});
