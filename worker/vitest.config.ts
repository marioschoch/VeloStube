import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          STRAVA_CLIENT_ID: 'test-client',
          STRAVA_CLIENT_SECRET: 'test-secret',
          STRAVA_VERIFY_TOKEN: 'test-verify',
          SESSION_SECRET: 'test-session-secret-0123456789abcdef',
          TOKEN_ENC_KEY: 'dGVzdC10b2tlbi1lbmNyeXB0aW9uLWtleS0zMmJ5dGU=',
          APP_ORIGIN: 'http://localhost:5173',
        },
      },
    }),
  ],
  test: {
    include: ['test/**/*.test.ts'],
  },
});
