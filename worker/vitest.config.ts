import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations(resolve('migrations')); // vitest runs with cwd = worker/
      return {
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            STRAVA_CLIENT_ID: 'test-client',
            STRAVA_CLIENT_SECRET: 'test-secret',
            STRAVA_VERIFY_TOKEN: 'test-verify',
            SESSION_SECRET: 'test-session-secret-0123456789abcdef',
            TOKEN_ENC_KEY: 'dGVzdC10b2tlbi1lbmNyeXB0aW9uLWtleS0zMmJ5dGU=',
            APP_ORIGIN: 'http://localhost:5173',
            DEV_LOGIN: '1',
            TEST_MIGRATIONS: migrations,
          },
        },
      };
    }),
  ],
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/apply-migrations.ts'],
  },
});
