import { chromium, type FullConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** Browser state of a rider who has entered their FTP once (the onboarding has its own test). */
export const ONBOARDED_STATE = 'e2e/.auth/onboarded.json';

export default async function globalSetup(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL ?? 'http://localhost:5173';
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${baseURL}/start`);
  await page.getByTestId('onboarding-ftp').fill('250');
  await page.getByTestId('onboarding-weight').fill('75');
  await page.getByTestId('onboarding-submit').click();
  await page.waitForSelector('.shell');
  mkdirSync(dirname(ONBOARDED_STATE), { recursive: true });
  await page.context().storageState({ path: ONBOARDED_STATE, indexedDB: true });
  await browser.close();
}
