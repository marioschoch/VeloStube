import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/db';
import { loadShots, nextShotAt, saveShot } from '@/ride/screenshots';

describe('ride screenshots', () => {
  beforeEach(() => db.rideShots.clear());

  it('are taken at 30 s, 1, 2, 4 … minutes, also after resuming a ride', () => {
    expect(nextShotAt(0)).toBe(30);
    expect(nextShotAt(30.02)).toBe(60);
    expect(nextShotAt(61)).toBe(120);
    expect(nextShotAt(3600)).toBe(3840);
  });

  it('keeps the last two of each ride', async () => {
    const shot = (el: number) => ({ el, jpeg: new Uint8Array([el]) });
    await Promise.all([30, 60, 120].map((el) => saveShot('a', shot(el))));
    await saveShot('b', shot(30));
    expect((await loadShots('a')).map((s) => s.el)).toEqual([60, 120]);
    expect((await loadShots('b')).map((s) => s.el)).toEqual([30]);
    expect(await loadShots('c')).toEqual([]);
  });
});
