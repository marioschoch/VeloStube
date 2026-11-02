/**
 * Simulated Zwift Click (SPEC §15): fake GATT with the Zwift service, answers the RideOn handshake
 * (plain, or encrypted with its own ECDH key) and sends real 0x37 button frames.
 */
import { UUID } from '@/ble/uuids';
import {
  deriveSessionKeys,
  encryptPacket,
  generateKeyPair,
  sharedSecret,
  type SessionKeys,
} from '../click/crypto';
import { encodeBattery, encodeClickButtons, isRideOn, RIDE_ON } from '../click/protocol';
import { FakeDevice, type FakeCharacteristic } from './fakeGatt';

export class SimClickDevice extends FakeDevice {
  private asyncCh: FakeCharacteristic;
  private txCh: FakeCharacteristic;
  private keys: SessionKeys | null = null;
  private counter = 0;
  private plus = false;
  private minus = false;
  handshakes = 0;

  constructor(id = 'sim-click', name = 'Zwift Click') {
    super(id, name);
    const svc = this.addService(UUID.ZWIFT);
    this.asyncCh = svc.addChar(UUID.ZWIFT_ASYNC, { props: { notify: true } });
    svc.addChar(UUID.ZWIFT_SYNC_RX, {
      props: { write: true, writeWithoutResponse: true },
      onWrite: (bytes) => this.onSyncRx(bytes),
    });
    this.txCh = svc.addChar(UUID.ZWIFT_SYNC_TX, { props: { indicate: true, read: true } });
    const bas = this.addService(UUID.BAS);
    bas.addChar(UUID.BATTERY_LEVEL, { props: { read: true }, onRead: () => Uint8Array.of(76) });
    this.onDisconnect = () => {
      this.keys = null;
      this.counter = 0;
    };
  }

  private async onSyncRx(bytes: Uint8Array): Promise<void> {
    if (!isRideOn(bytes)) return;
    this.handshakes++;
    const resp: number[] = [...RIDE_ON, 0x01, 0x03];
    if (bytes.length >= 8 + 64) {
      const appPub = bytes.slice(8, 72);
      const kp = await generateKeyPair();
      const secret = await sharedSecret(kp.privateKey, appPub);
      this.keys = await deriveSessionKeys(secret, kp.publicRaw, appPub);
      resp.push(...kp.publicRaw);
    } else {
      this.keys = null;
    }
    setTimeout(() => {
      this.txCh.push(resp);
      this.send(encodeBattery(76));
      this.send(encodeClickButtons(false, false));
    }, 10);
  }

  private send(plain: Uint8Array): void {
    const out = this.keys ? encryptPacket(this.keys, this.counter++, plain) : plain;
    this.asyncCh.push(out);
  }

  press(button: 'plus' | 'minus', pressed: boolean): void {
    if (button === 'plus') this.plus = pressed;
    else this.minus = pressed;
    this.send(encodeClickButtons(this.plus, this.minus));
  }
}
