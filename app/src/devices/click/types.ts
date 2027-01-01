/** Controller interface (SPEC §5.1). */
export interface ButtonEvent {
  button: string;
  pressed: boolean;
}

export interface Controller {
  onButton(cb: (e: ButtonEvent) => void): () => void;
}

/** A BLE controller the device hub can manage. */
export interface ConnectableController extends Controller {
  readonly name: string;
  readonly deviceId: string;
  readonly connected: boolean;
  batteryPct: number | null;
  /** Start of its button names (`click` in `click.plus`), several for some models. */
  readonly prefixes: string[];
  /** e.g. "Click v1 (plain)", "Click v1 (encrypted)", "Click V2 (locked)". */
  readonly variant: string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  onConnectionChange(cb: (connected: boolean) => void): () => void;
  onLog(cb: (line: string) => void): () => void;
  dispose(): void;
}
