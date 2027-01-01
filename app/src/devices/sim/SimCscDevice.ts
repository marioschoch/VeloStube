import { UUID } from '@/ble/uuids';
import { encodeCsc } from '../csc/protocol';
import { FakeDevice } from './fakeGatt';

/** Simulated speed and cadence sensor: counts the turns of the simulated wheel and crank. */
export class SimCscDevice extends FakeDevice {
  constructor(source: () => { cadenceRpm: number; speedMps: number }, id = 'sim-csc', name = 'SIM CADENCE') {
    super(id, name);
    const meas = this.addService(UUID.CSC).addChar(UUID.CSC_MEASUREMENT, { props: { notify: true } });
    let crank = 0;
    let wheel = 0;
    let crankAt = 0;
    let wheelAt = 0;
    let timer: ReturnType<typeof setInterval> | null = null;
    const turn = (revs: number, perSec: number, at: number, t: number, dt: number): [number, number] => {
      const next = revs + perSec * dt;
      return Math.floor(next) > Math.floor(revs) ? [next, t - (next % 1) / perSec] : [next, at];
    };
    this.onConnect = () => {
      const start = performance.now();
      let last = 0;
      timer = setInterval(() => {
        const t = (performance.now() - start) / 1000;
        const { cadenceRpm, speedMps } = source();
        [crank, crankAt] = turn(crank, cadenceRpm / 60, crankAt, t, t - last);
        [wheel, wheelAt] = turn(wheel, speedMps / 2.105, wheelAt, t, t - last);
        last = t;
        meas.push(
          encodeCsc({
            wheelRevs: Math.floor(wheel),
            lastWheelEventTime: Math.round(wheelAt * 1024) & 0xffff,
            crankRevs: Math.floor(crank),
            lastCrankEventTime: Math.round(crankAt * 1024) & 0xffff,
          }),
        );
      }, 500);
    };
    this.onDisconnect = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
  }
}
