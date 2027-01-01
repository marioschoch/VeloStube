import type { BleDevice, GattServer } from '@/ble/types';
import { getService, subscribe, tryGetChar, writeChar } from '@/ble/gatt';
import { asBytes } from '@/ble/bytes';
import { Emitter } from '@/trainer/types';
import { BleDeviceBase } from '../bleTrainerBase';
import type { ButtonStates } from '../click/protocol';
import type { ButtonEvent, ConnectableController } from '../click/types';
import type { ControllerProfile } from './profiles';

/** A shifter or controller described by a profile. */
export class BleController extends BleDeviceBase implements ConnectableController {
  private readonly buttons = new Emitter<ButtonEvent>();
  private states: ButtonStates = {};

  constructor(
    device: BleDevice,
    private readonly profile: ControllerProfile,
  ) {
    super(device);
  }

  get variant(): string {
    return this.profile.name;
  }

  get prefixes(): string[] {
    return [this.profile.prefix];
  }

  onButton(cb: (e: ButtonEvent) => void): () => void {
    return this.buttons.on(cb);
  }

  protected async setup(server: GattServer): Promise<void> {
    const { service, chars, parser, hello } = this.profile;
    const svc = await getService(server, service);
    const parse = parser();
    for (const id of chars) {
      const ch = await tryGetChar(svc, id);
      if (!ch) continue;
      this.unsubs.push(
        await subscribe(ch, (dv) => {
          this.log('rx', dv);
          const p = parse(asBytes(dv));
          if (!p) return;
          if ('tap' in p) {
            this.set(p.tap, true);
            setTimeout(() => this.set(p.tap, false), 60);
          } else for (const [b, pressed] of Object.entries(p.states)) this.set(b, pressed);
        }),
      );
    }
    if (this.unsubs.length === 0) throw new Error('no-controller');
    if (hello) {
      const ch = await tryGetChar(svc, hello.char);
      if (ch) await writeChar(ch, hello.bytes()).catch(() => undefined);
    }
  }

  private set(button: string, pressed: boolean): void {
    if ((this.states[button] ?? false) === pressed) return;
    this.states[button] = pressed;
    this.buttons.emit({ button, pressed });
  }

  protected onTransportLost(): void {
    for (const [b, pressed] of Object.entries(this.states)) if (pressed) this.set(b, false);
  }
}
