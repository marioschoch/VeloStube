/** What the rider can see next, in LV95: decides which pieces of the world exist at all. */
import { KEEP_BEHIND_M } from './quality';

export interface View {
  e: number;
  n: number;
  /** Unit direction of travel. */
  fe: number;
  fn: number;
  /** Points of the road ahead (E, N pairs): switchbacks run behind the rider's back and must be ready. */
  ahead: number[];
}

/**
 * Whether a square cell is needed: within `radius` in front, only a camera's length behind, or on the road ahead.
 * `slack` widens the test for cells that already exist, so they don't flicker at the border.
 */
export function needed(v: View, ce: number, cn: number, size: number, radius: number, slack = 0): boolean {
  const de = ce - v.e;
  const dn = cn - v.n;
  const half = size * 0.71;
  const d = Math.hypot(de, dn);
  if (d > radius + half + slack) return false;
  if (de * v.fe + dn * v.fn > -(half + KEEP_BEHIND_M + slack)) return true;
  const reach = size / 2 + 60 + slack;
  for (let i = 0; i < v.ahead.length; i += 2)
    if (Math.abs(v.ahead[i]! - ce) < reach && Math.abs(v.ahead[i + 1]! - cn) < reach) return true;
  return false;
}
