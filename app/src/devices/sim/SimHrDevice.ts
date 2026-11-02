import { UUID } from '@/ble/uuids';
import { encodeHeartRate } from '../hr/protocol';
import { FakeDevice, type FakeCharacteristic } from './fakeGatt';

/** Simulated HR strap: heart rate follows the power of a source (τ ≈ 20 s) plus a little noise. */
export class SimHrDevice extends FakeDevice {
  bpm = 70;
  private meas: FakeCharacteristic;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly powerSource: () => number,
    id = 'sim-hr',
    name = 'SIM HRM',
  ) {
    super(id, name);
    const svc = this.addService(UUID.HRS);
    this.meas = svc.addChar(UUID.HR_MEASUREMENT, { props: { notify: true } });
    const bas = this.addService(UUID.BAS);
    bas.addChar(UUID.BATTERY_LEVEL, { props: { read: true, notify: true }, onRead: () => Uint8Array.of(87) });
    this.onConnect = () => {
      this.timer = setInterval(() => this.tick(1), 1000);
    };
    this.onDisconnect = () => {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    };
  }

  tick(dt: number): void {
    const target = Math.min(195, 62 + 0.38 * this.powerSource());
    this.bpm += (target - this.bpm) * (1 - Math.exp(-dt / 20));
    const noisy = this.bpm + (Math.random() - 0.5) * 2;
    this.meas.push(encodeHeartRate(noisy));
  }
}
