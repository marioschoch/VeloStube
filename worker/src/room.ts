import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';

/** Multiplayer room (one Durable Object per room). Implemented in P7. */
export class Room extends DurableObject<Env> {
  override async fetch(_request: Request): Promise<Response> {
    return new Response('not implemented', { status: 501 });
  }
}
