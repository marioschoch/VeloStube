/**
 * Time-sliced streaming. World pieces are built by generators that yield often; the queue advances them, most
 * urgent first, only until the frame's deadline — so nothing the rider approaches ever costs a dropped frame.
 */
export type Build = Generator<void, void, void>;

interface Job {
  key: string;
  prio: number;
  gen: Build;
}

export class JobQueue {
  private readonly jobs = new Map<string, Job>();

  get size(): number {
    return this.jobs.size;
  }

  has(key: string): boolean {
    return this.jobs.has(key);
  }

  add(key: string, prio: number, gen: Build): void {
    this.jobs.get(key)?.gen.return();
    this.jobs.set(key, { key, prio, gen });
  }

  /** Lower = sooner. */
  setPriority(key: string, prio: number): void {
    const j = this.jobs.get(key);
    if (j) j.prio = prio;
  }

  cancel(key: string): void {
    const j = this.jobs.get(key);
    if (!j) return;
    this.jobs.delete(key);
    j.gen.return();
  }

  /** Work until `deadline` (performance.now() time); always at least one step so slow machines still progress. */
  run(deadline: number): void {
    do {
      let best: Job | null = null;
      for (const j of this.jobs.values()) if (!best || j.prio < best.prio) best = j;
      if (!best) return;
      try {
        if (best.gen.next().done) this.jobs.delete(best.key);
      } catch (err) {
        // one broken piece must not stop the ride
        console.warn(`world: building ${best.key} failed`, err);
        this.jobs.delete(best.key);
      }
    } while (performance.now() < deadline);
  }

  clear(): void {
    for (const j of this.jobs.values()) j.gen.return();
    this.jobs.clear();
  }
}
