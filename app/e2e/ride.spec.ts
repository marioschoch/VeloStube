import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { decodeFit } from '../src/ride/fit';

test('ride in the simulator, finish, summary, valid FIT download', async ({ page }) => {
  await page.goto('/geraete?sim=1');
  await page.getByTestId('pair-trainer').click();
  await expect(page.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
  await page.goto('/fahren');
  await page.getByTestId('setup-mode').selectOption('sim');
  await page.getByTestId('setup-start').click();
  await expect(page.getByTestId('ride-screen')).toBeVisible();
  // let the trainer reconnect after navigation and the rider pedal ~15 s
  await expect(page.getByTestId('ride-time')).toContainText(/0:1[5-9]|0:2\d/, { timeout: 40_000 });
  await expect(page.getByTestId('ride-power').locator('.value')).not.toHaveText('0');
  await page.keyboard.press('Escape');
  await page.getByTestId('ride-finish').click();
  await expect(page.getByTestId('summary')).toBeVisible();
  await expect(page.getByTestId('sum-avg-power')).toContainText(/\d{2,3}/);
  await expect(page.getByTestId('chart-power').locator('canvas')).toBeVisible();
  const dl = page.waitForEvent('download');
  await page.getByTestId('download-fit').click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^velostube-\d{8}-\d{4}\.fit$/);
  const bytes = new Uint8Array(readFileSync((await file.path())!));
  const fit = decodeFit(bytes);
  expect(fit.ok).toBe(true);
  expect(fit.errors).toHaveLength(0);
  expect(fit.messages.fileIdMesgs![0]!.manufacturer).toBe('development');
  expect(fit.messages.sessionMesgs![0]!.subSport).toBe('virtualActivity');
  expect(fit.messages.recordMesgs!.length).toBeGreaterThanOrEqual(15);
});

test('crash safety: reload during a ride offers to save it', async ({ page }) => {
  await page.goto('/geraete?sim=1');
  await page.getByTestId('pair-trainer').click();
  await expect(page.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
  await page.goto('/fahren');
  await page.getByTestId('setup-start').click();
  await expect(page.getByTestId('ride-time')).toContainText(/0:1[2-9]/, { timeout: 40_000 });
  await page.goto('/');
  await expect(page.getByTestId('recovery-banner')).toBeVisible();
  await page.getByTestId('recovery-save').click();
  await expect(page.getByTestId('summary')).toBeVisible();
});
