import type { GattCharacteristic, GattServer } from '@/ble/types';
import { getService, subscribe, tryGetChar, tryRead, writeChar } from '@/ble/gatt';
import { UUID } from '@/ble/uuids';
import { WriteQueue } from '@/ble/writeQueue';
import type { AnyTrainer, SimParams, TrainerData } from '@/trainer/types';
import { BleTrainerBase } from '../bleTrainerBase';
import {
  describeControlCommand,
  encodeRequestControl,
  encodeReset,
  encodeSetTargetPower,
  encodeSetTargetResistance,
  encodeSimParams,
  encodeStartResume,
  FTMS_OP,
  FTMS_RESULT,
  FTMS_RESULT_NAMES,
  parseControlResponse,
  parseFeature,
  parseIndoorBikeData,
  parsePowerRange,
  parseStatus,
} from './protocol';

/** Rate limits (SPEC §4.1): sim/grade ≤ 4 Hz, ERG ≤ 2 Hz. */
export const SIM_MIN_INTERVAL_MS = 250;
export const ERG_MIN_INTERVAL_MS = 500;

/** Resistance steps (0.1) for trainers that don't publish their range: 1.0 … 32.0 as on most spin bikes. */
const DEFAULT_LEVELS = { min: 10, max: 320, increment: 10 };

type Cap = 'erg' | 'sim' | 'level';
type Failure = 'not-supported' | 'invalid' | 'other';

/**
 * Fitness Machine Service. Real devices leave out large parts of it, so only the service itself and either bike
 * data or the control point are required; what the brake can do is corrected by what the trainer refuses.
 */
export class FtmsTrainer extends BleTrainerBase implements AnyTrainer {
  readonly kind = 'ftms' as const;
  private control: GattCharacteristic | null = null;
  private queue: WriteQueue | null = null;
  private hasControl = false;
  private levels = DEFAULT_LEVELS;
  private levelBytes: 1 | 2 = 2;
  /** Commands that failed with "control not permitted" and are retried once after re-requesting control. */
  private retried = new Set<string>();

  protected async setup(server: GattServer): Promise<void> {
    const ftms = await getService(server, UUID.FTMS);
    this.hasControl = false;

    const ibd = await tryGetChar(ftms, UUID.FTMS_INDOOR_BIKE_DATA);
    this.control = await tryGetChar(ftms, UUID.FTMS_CONTROL_POINT);
    const control = this.control;
    if (!ibd && !control) throw new Error('FTMS without bike data and control point');

    await this.readCapabilities(ftms, !!control);
    if (ibd) this.unsubs.push(await subscribe(ibd, (dv) => this.onIndoorBikeData(dv)));

    const status = await tryGetChar(ftms, UUID.FTMS_STATUS);
    if (status) {
      try {
        this.unsubs.push(await subscribe(status, (dv) => this.onStatus(dv)));
      } catch {
        /* optional */
      }
    }
    if (!control) return;

    this.queue = new WriteQueue({
      awaitResponse: true,
      responseTimeoutMs: 1500,
      send: async (bytes) => {
        this.log(
          'tx',
          bytes,
          describeControlCommand(new DataView(bytes.buffer, bytes.byteOffset, bytes.length)),
        );
        await writeChar(control, bytes, true);
      },
      onLog: (m) => this.log('--', null, m),
    });
    try {
      this.unsubs.push(await subscribe(control, (dv) => this.onControlResponse(dv)));
    } catch {
      this.log('--', null, 'control point sends no responses');
    }

    if (!(await this.requestControl())) {
      // Some bikes hand over control only after a reset.
      await this.queue?.enqueue('reset', encodeReset(), { responseKey: FTMS_OP.RESET, priority: 10 });
      await this.requestControl();
    }
    void this.queue?.enqueue('start', encodeStartResume(), { responseKey: FTMS_OP.START_RESUME });
  }

  private async readCapabilities(
    ftms: Awaited<ReturnType<typeof getService>>,
    controllable: boolean,
  ): Promise<void> {
    if (!controllable) {
      this.caps = { erg: false, sim: false, level: false };
      return;
    }
    const caps = { erg: true, sim: true, level: false };
    const feature = await tryRead(ftms, UUID.FTMS_FEATURE);
    if (feature) {
      const f = parseFeature(feature);
      this.log('--', null, `features machine=0x${f.machine.toString(16)} target=0x${f.target.toString(16)}`);
      // Some firmwares report no target flags at all although control works: try, and learn from refusals.
      const any = f.powerTarget || f.simulation || f.resistanceTarget;
      caps.erg = any ? f.powerTarget : true;
      caps.sim = any ? f.simulation : true;
      caps.level = any ? f.resistanceTarget : true;
    }
    this.caps = this.withoutRefused(caps);
    const range = await tryRead(ftms, UUID.FTMS_SUPPORTED_POWER_RANGE);
    if (range && range.byteLength >= 4) {
      const r = parsePowerRange(range);
      // Nonsense ranges (0…0, 0…25) must not cap the target.
      if (r.max > r.min && r.max >= 100)
        this.caps = { ...this.caps, powerRange: [Math.max(0, r.min), r.max] };
    }
    this.levels = DEFAULT_LEVELS;
    if (caps.level) {
      const lv = await tryRead(ftms, UUID.FTMS_SUPPORTED_RESISTANCE_RANGE);
      if (lv && lv.byteLength >= 4) {
        const r = parsePowerRange(lv); // same layout: sint16 min, sint16 max, uint16 step
        if (r.max > r.min) this.levels = { ...r, increment: Math.max(1, r.increment) };
      }
    }
  }

  protected onTransportLost(): void {
    this.queue?.clear();
    this.queue = null;
    this.control = null;
    this.hasControl = false;
  }

  async requestControl(): Promise<boolean> {
    if (!this.queue) return false;
    const r = await this.queue.enqueue('control', encodeRequestControl(), {
      responseKey: FTMS_OP.REQUEST_CONTROL,
      priority: 10,
    });
    this.hasControl = r.ok;
    if (!r.ok) this.log('--', null, `request control failed (${r.reason})`);
    return r.ok;
  }

  async setErg(watts: number): Promise<void> {
    const f = await this.sendControl(
      'erg',
      encodeSetTargetPower(watts),
      FTMS_OP.SET_TARGET_POWER,
      ERG_MIN_INTERVAL_MS,
    );
    if (f === 'not-supported') this.dropCap('erg');
  }

  async setSim(p: SimParams): Promise<void> {
    const f = await this.sendControl('sim', encodeSimParams(p), FTMS_OP.SET_SIM_PARAMS, SIM_MIN_INTERVAL_MS);
    if (f === 'not-supported') this.dropCap('sim');
  }

  async setLevel(fraction: number): Promise<void> {
    const { min, max, increment } = this.levels;
    const raw = min + Math.round((fraction * (max - min)) / increment) * increment;
    const send = () =>
      this.sendControl(
        'level',
        encodeSetTargetResistance(raw, this.levelBytes),
        FTMS_OP.SET_TARGET_RESISTANCE,
        ERG_MIN_INTERVAL_MS,
      );
    let f = await send();
    if (f && f !== 'other' && this.levelBytes === 2) {
      this.levelBytes = 1; // older one-byte form
      f = await send();
      if (f) this.levelBytes = 2;
    }
    if (f === 'not-supported') this.dropCap('level');
  }

  get controlGranted(): boolean {
    return this.hasControl;
  }

  /** Returns how the command failed, or null when it was accepted (or not answered at all). */
  private async sendControl(
    key: Cap,
    bytes: Uint8Array,
    op: number,
    minIntervalMs: number,
  ): Promise<Failure | null> {
    if (!this.queue) return null;
    let r = await this.queue.enqueue(key, bytes, { responseKey: op, minIntervalMs });
    if (
      !r.ok &&
      r.reason === 'rejected' &&
      r.code === FTMS_RESULT.CONTROL_NOT_PERMITTED &&
      !this.retried.has(key)
    ) {
      this.retried.add(key);
      const granted = await this.requestControl();
      if (granted && this.queue) r = await this.queue.enqueue(key, bytes, { responseKey: op });
      this.retried.delete(key);
    }
    if (r.ok || r.reason !== 'rejected') return null;
    return r.code === FTMS_RESULT.NOT_SUPPORTED
      ? 'not-supported'
      : r.code === FTMS_RESULT.INVALID_PARAMETER
        ? 'invalid'
        : 'other';
  }

  private onIndoorBikeData(dv: DataView): void {
    if (dv.byteLength < 2) return;
    const d = parseIndoorBikeData(dv);
    const patch: Partial<TrainerData> = {};
    if (d.speedKmh !== undefined) patch.speedKmh = d.speedKmh;
    if (d.powerW !== undefined) patch.powerW = Math.max(0, d.powerW);
    if (d.cadenceRpm !== undefined) patch.cadenceRpm = d.cadenceRpm;
    if (d.heartRateBpm !== undefined && d.heartRateBpm > 0) patch.hrBpm = d.heartRateBpm;
    this.emitData(patch);
  }

  private onControlResponse(dv: DataView): void {
    const r = parseControlResponse(dv);
    if (!r) return;
    this.log(
      'rx',
      dv,
      `response op=0x${r.requestOp.toString(16)} ${FTMS_RESULT_NAMES[r.result] ?? r.result}`,
    );
    if (r.requestOp === FTMS_OP.REQUEST_CONTROL) this.hasControl = r.ok;
    this.queue?.handleResponse(r.requestOp, r.ok, r.result);
  }

  private onStatus(dv: DataView): void {
    const s = parseStatus(dv);
    this.log('rx', dv, `status ${s.kind}`);
    if (s.kind === 'controlPermissionLost') {
      this.hasControl = false;
      void this.requestControl();
    }
  }
}
