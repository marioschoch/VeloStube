import type { GattServer } from '@/ble/types';
import { subscribe, tryGetChar, tryGetService, type Unsubscribe } from '@/ble/gatt';
import { UUID } from '@/ble/uuids';
import { BIKE } from '@/physics/bike';
import { parseCsc, WheelSpeed } from '../csc/protocol';
import { CrankCadence, parseCyclingPower } from './protocol';

export interface CyclingSensorData {
  powerW?: number;
  cadenceRpm?: number;
  speedKmh?: number;
}

/**
 * Read power, cadence and speed from the standard Cycling Power (0x1818) and Speed/Cadence (0x1816) services of
 * a device. Returns the subscriptions (none when it has neither service).
 */
export async function subscribeCyclingSensors(
  server: GattServer,
  which: { power?: boolean; csc?: boolean },
  onData: (d: CyclingSensorData) => void,
): Promise<Unsubscribe[]> {
  const out: Unsubscribe[] = [];
  const open = async (service: string, char: string, cb: (dv: DataView) => void) => {
    const svc = await tryGetService(server, service);
    const ch = svc && (await tryGetChar(svc, char));
    if (!ch) return;
    try {
      out.push(await subscribe(ch, cb));
    } catch {
      /* not readable */
    }
  };
  if (which.power !== false) {
    const crank = new CrankCadence();
    const wheel = new WheelSpeed(2048, BIKE.wheelCircumferenceM);
    await open(UUID.CPS, UUID.CPS_MEASUREMENT, (dv) => {
      if (dv.byteLength < 4) return;
      const m = parseCyclingPower(dv);
      const now = Date.now();
      const d: CyclingSensorData = { powerW: Math.max(0, m.powerW) };
      if (m.crankRevs !== undefined && m.lastCrankEventTime !== undefined)
        d.cadenceRpm = crank.update(m.crankRevs, m.lastCrankEventTime, now);
      if (m.wheelRevs !== undefined && m.lastWheelEventTime !== undefined)
        d.speedKmh = wheel.update(m.wheelRevs, m.lastWheelEventTime, now);
      onData(d);
    });
  }
  if (which.csc !== false) {
    const crank = new CrankCadence();
    const wheel = new WheelSpeed(1024, BIKE.wheelCircumferenceM);
    await open(UUID.CSC, UUID.CSC_MEASUREMENT, (dv) => {
      const m = parseCsc(dv);
      const now = Date.now();
      const d: CyclingSensorData = {};
      if (m.crankRevs !== undefined && m.lastCrankEventTime !== undefined)
        d.cadenceRpm = crank.update(m.crankRevs, m.lastCrankEventTime, now);
      if (m.wheelRevs !== undefined && m.lastWheelEventTime !== undefined)
        d.speedKmh = wheel.update(m.wheelRevs, m.lastWheelEventTime, now);
      if (d.cadenceRpm !== undefined || d.speedKmh !== undefined) onData(d);
    });
  }
  return out;
}
