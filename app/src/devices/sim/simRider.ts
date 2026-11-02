/**
 * Simulated rider (SPEC §15): scripted or keyboard-controlled power and cadence.
 *
 * - `power` mode: the rider holds `powerW`; under resistance (SIM) the cadence follows from the trainer load.
 * - `cadence` mode: the rider holds `cadenceRpm`; the trainer load determines the power.
 * In ERG mode the trainer holds the target power and the rider's cadence is used directly.
 */
export type SimRiderMode = 'power' | 'cadence';

export interface SimRiderState {
  mode: SimRiderMode;
  powerW: number;
  cadenceRpm: number;
  /** When true the rider stops pedalling (cadence 0, power 0). */
  coasting: boolean;
}

type Listener = (s: SimRiderState) => void;

class SimRider {
  private s: SimRiderState = { mode: 'power', powerW: 200, cadenceRpm: 90, coasting: false };
  private readonly listeners = new Set<Listener>();
  /** Optional script: returns overrides for a given elapsed time (s). */
  private script: ((tSec: number) => Partial<SimRiderState>) | null = null;
  private scriptStart = 0;

  get state(): SimRiderState {
    if (this.script) {
      return { ...this.s, ...this.script((Date.now() - this.scriptStart) / 1000) };
    }
    return this.s;
  }

  set(patch: Partial<SimRiderState>): void {
    this.s = { ...this.s, ...patch };
    this.s.powerW = Math.max(0, Math.min(2000, this.s.powerW));
    this.s.cadenceRpm = Math.max(0, Math.min(200, this.s.cadenceRpm));
    for (const l of this.listeners) l(this.s);
  }

  setScript(fn: ((tSec: number) => Partial<SimRiderState>) | null): void {
    this.script = fn;
    this.scriptStart = Date.now();
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

export const simRider = new SimRider();
