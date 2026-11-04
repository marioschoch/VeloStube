import { defineConfig, devices } from '@playwright/test';

const withWorker = process.env.VELOSTUBE_E2E_WORKER === '1';

export default defineConfig({
  testDir: './e2e',
  // Every test starts as a rider who already entered their FTP once (see e2e/onboarding.spec.ts).
  globalSetup: './e2e/global-setup.ts',
  timeout: 240_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    acceptDownloads: true,
    viewport: { width: 1600, height: 900 },
    storageState: 'e2e/.auth/onboarded.json',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1600, height: 900 },
        launchOptions: { args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
      },
    },
  ],
  webServer: [
    {
      command: 'pnpm dev',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
      timeout: 120_000,
    },
    ...(withWorker
      ? [
          {
            command: 'pnpm --filter @velostube/worker dev:e2e',
            url: 'http://127.0.0.1:8787/api/health',
            reuseExistingServer: true,
            timeout: 120_000,
          },
        ]
      : []),
  ],
});
