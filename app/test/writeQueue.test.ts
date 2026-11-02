import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WriteQueue } from '@/ble/writeQueue';
import { backoffDelayMs, Reconnector } from '@/ble/reconnect';
import { ErgProtection } from '@/trainer/ergProtection';

const b = (...x: number[]) => Uint8Array.from(x);

describe('WriteQueue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps at most one outstanding write until the response arrives', async () => {
    const sent: number[][] = [];
    const q = new WriteQueue({ awaitResponse: true, send: async (x) => void sent.push([...x]) });
    const r1 = q.enqueue('a', b(1), { responseKey: 1 });
    const r2 = q.enqueue('b', b(2), { responseKey: 2 });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([[1]]);
    q.handleResponse(1, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([[1], [2]]);
    q.handleResponse(2, true);
    expect(await r1).toEqual({ ok: true });
    expect(await r2).toEqual({ ok: true });
  });

  it('coalesces: only the latest pending payload of a key is sent', async () => {
    const sent: number[][] = [];
    const q = new WriteQueue({ awaitResponse: true, send: async (x) => void sent.push([...x]) });
    void q.enqueue('ctl', b(0), { responseKey: 0 });
    await vi.advanceTimersByTimeAsync(0);
    const p1 = q.enqueue('sim', b(0x11, 1), { responseKey: 0x11 });
    const p2 = q.enqueue('sim', b(0x11, 2), { responseKey: 0x11 });
    const p3 = q.enqueue('sim', b(0x11, 3), { responseKey: 0x11 });
    q.handleResponse(0, true);
    await vi.advanceTimersByTimeAsync(0);
    q.handleResponse(0x11, true);
    await Promise.all([p1, p2, p3]);
    expect(sent).toEqual([[0], [0x11, 3]]);
  });

  it('rate-limits each key (e.g. sim ≤ 4 Hz)', async () => {
    const times: number[] = [];
    const q = new WriteQueue({ awaitResponse: false, send: async () => void times.push(Date.now()) });
    const t0 = Date.now();
    for (let i = 0; i < 20; i++) {
      void q.enqueue('sim', b(i), { minIntervalMs: 250 });
      await vi.advanceTimersByTimeAsync(50);
    }
    await vi.advanceTimersByTimeAsync(500);
    const deltas = times.slice(1).map((t, i) => t - times[i]!);
    expect(deltas.every((d) => d >= 250)).toBe(true);
    expect(times.length).toBeLessThanOrEqual(Math.ceil((Date.now() - t0) / 250) + 1);
  });

  it('times out when no response arrives and continues', async () => {
    const sent: number[][] = [];
    const q = new WriteQueue({
      awaitResponse: true,
      responseTimeoutMs: 1000,
      send: async (x) => void sent.push([...x]),
    });
    const r = q.enqueue('a', b(1), { responseKey: 1 });
    void q.enqueue('b', b(2), { responseKey: 2 });
    await vi.advanceTimersByTimeAsync(1001);
    expect(await r).toMatchObject({ ok: false, reason: 'timeout' });
    expect(sent).toEqual([[1], [2]]);
  });

  it('accepts a response that arrives before the write promise resolves', async () => {
    const q: WriteQueue = new WriteQueue({
      awaitResponse: true,
      send: async () => {
        q.handleResponse(5, true); // indication fires during the write
      },
    });
    const r = q.enqueue('erg', b(5, 200, 0), { responseKey: 5 });
    await vi.advanceTimersByTimeAsync(0);
    expect(await r).toEqual({ ok: true });
    expect(q.size).toBe(0);
  });

  it('reports rejections with the result code', async () => {
    const q = new WriteQueue({ awaitResponse: true, send: async () => undefined });
    const r = q.enqueue('erg', b(5), { responseKey: 5 });
    await vi.advanceTimersByTimeAsync(0);
    q.handleResponse(5, false, 0x05);
    expect(await r).toEqual({ ok: false, reason: 'rejected', code: 0x05 });
  });

  it('runs higher-priority commands first', async () => {
    const sent: number[] = [];
    const q = new WriteQueue({ awaitResponse: false, send: async (x) => void sent.push(x[0]!) });
    // block the queue with a pending send
    void q.enqueue('a', b(1));
    void q.enqueue('b', b(2));
    void q.enqueue('ctl', b(0), { priority: 10 });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([1, 0, 2]);
  });

  it('clear() resolves everything as cleared', async () => {
    const q = new WriteQueue({ awaitResponse: true, send: async () => undefined });
    const r1 = q.enqueue('a', b(1), { responseKey: 1 });
    const r2 = q.enqueue('b', b(2), { responseKey: 2 });
    await vi.advanceTimersByTimeAsync(0);
    q.clear();
    expect(await r1).toMatchObject({ ok: false, reason: 'cleared' });
    expect(await r2).toMatchObject({ ok: false, reason: 'cleared' });
  });
});

describe('reconnect backoff (1, 2, 4, 8, then every 10 s)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('schedule', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(backoffDelayMs)).toEqual([1000, 2000, 4000, 8000, 10000, 10000, 10000]);
  });

  it('retries until success', async () => {
    let calls = 0;
    const attemptsAt: number[] = [];
    const t0 = Date.now();
    const r = new Reconnector(async () => {
      calls++;
      attemptsAt.push(Date.now() - t0);
      if (calls < 4) throw new Error('nope');
    });
    r.start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls).toBe(4);
    expect(attemptsAt).toEqual([1000, 3000, 7000, 15000]);
    expect(r.state).toBe('idle');
  });
});

describe('ERG low-cadence protection (SPEC §6.4)', () => {
  it('ramps to 50 % after 3 s below 50 rpm and restores over 10 s above 70 rpm', () => {
    const p = new ErgProtection();
    let f = 1;
    for (let i = 0; i < 20; i++) f = p.update(0.1, 45); // 2 s
    expect(f).toBe(1);
    for (let i = 0; i < 50; i++) f = p.update(0.1, 45); // +5 s
    expect(f).toBeCloseTo(0.5, 5);
    for (let i = 0; i < 50; i++) f = p.update(0.1, 60); // between thresholds: stays reduced
    expect(f).toBeCloseTo(0.5, 5);
    for (let i = 0; i < 50; i++) f = p.update(0.1, 85); // 5 s above 70 → halfway back
    expect(f).toBeCloseTo(0.75, 2);
    for (let i = 0; i < 60; i++) f = p.update(0.1, 85);
    expect(f).toBe(1);
  });
});
