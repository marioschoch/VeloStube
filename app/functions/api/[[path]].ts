/**
 * Pages Function: forwards every /api/* request (incl. WebSocket upgrades for group rides) to the Worker
 * `velostube-api` via the `API` service binding (see app/wrangler.jsonc).
 */
interface Env {
  API: { fetch: (request: Request) => Promise<Response> };
}

export const onRequest = (context: { request: Request; env: Env }): Promise<Response> =>
  context.env.API.fetch(context.request);
