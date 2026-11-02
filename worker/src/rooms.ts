import type { Context, Hono } from 'hono';
import type { Env } from './env';

type AppEnv = { Bindings: Env; Variables: { userId: string } };
type Mw = (c: Context<AppEnv>, next: () => Promise<void>) => Promise<Response | void>;

/** Multiplayer room routes — implemented in P7. */
export function roomRoutes(_app: Hono<AppEnv>, _auth: Mw): void {
  /* P7 */
}
