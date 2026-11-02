import { Hono } from 'hono';
import type { Env } from './env';

export { Room } from './room';

const app = new Hono<{ Bindings: Env }>();

app.get('/api/health', (c) => c.json({ ok: true, service: 'swizt-api', time: Date.now() }));

export default app;
