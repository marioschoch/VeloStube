/**
 * One GATT operation at a time per device. Browsers reject overlapping operations on the same device
 * ("GATT operation already in progress"), and several trainers drop the link when they get them anyway.
 * Every read, write and subscription goes through here, so drivers don't have to know about each other.
 */

const chains = new WeakMap<object, Promise<unknown>>();

/** Longest time one operation may block the next one on the same device. */
export const GATT_OP_TIMEOUT_MS = 10_000;
const BUSY_RETRIES = 4;
const BUSY_DELAY_MS = 80;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function isBusy(err: unknown): boolean {
  return err instanceof Error && /already in progress|in progress/i.test(err.message);
}

async function withBusyRetry<T>(op: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await op();
    } catch (err) {
      if (!isBusy(err) || i >= BUSY_RETRIES) throw err;
      await sleep(BUSY_DELAY_MS * (i + 1));
    }
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('GATT operation timed out')), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/** Run `op` after all earlier operations on the same device have settled. */
export function runGatt<T>(owner: object, op: () => Promise<T>): Promise<T> {
  const before = chains.get(owner);
  const run = () => withTimeout(withBusyRetry(op), GATT_OP_TIMEOUT_MS);
  const result = before ? before.then(run, run) : run();
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  chains.set(owner, settled);
  void settled.then(() => {
    if (chains.get(owner) === settled) chains.delete(owner);
  });
  return result;
}
