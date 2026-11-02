import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test';

declare global {
  // Declaration merging with the Workers types requires a namespace here.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      BUCKET: R2Bucket;
      ROOMS: DurableObjectNamespace;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
