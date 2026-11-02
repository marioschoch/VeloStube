import { expect, test } from '@playwright/test';

test('pair the simulated trainer and drive ERG', async ({ page }) => {
  await page.goto('/geraete?sim=1');
  await page.getByTestId('pair-trainer').click();
  await expect(page.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
  await expect(page.getByTestId('device-trainer')).toContainText('FTMS');
  // Simulated rider holds 200 W by default (no trainer control yet)
  await expect(page.getByTestId('hud-power')).toContainText(/1\d\d|2\d\d/);
  await page.getByTestId('manual-erg').fill('300');
  await page.getByTestId('manual-erg-apply').click();
  await expect(page.getByTestId('hud-power').locator('.value')).toHaveText(/^(29\d|30\d)$/, {
    timeout: 10_000,
  });
  await page.getByTestId('pair-hr').click();
  await expect(page.getByTestId('device-hr').getByText('Verbunden')).toBeVisible();
  await expect(page.getByTestId('hud-hr').locator('.value')).toHaveText(/^\d+$/);
});

test('BLE debug page works with a simulated device', async ({ page }) => {
  await page.goto('/debug/ble?sim=1');
  await page.getByTestId('debug-sim-select').selectOption('sim-trainer');
  await page.getByTestId('debug-sim-connect').click();
  const table = page.getByTestId('debug-chars');
  await expect(table).toContainText('Indoor Bike Data');
  await expect(table).toContainText('FTMS Control Point');
  await page.getByTestId('sub-00002ad2-0000-1000-8000-00805f9b34fb').click();
  await expect(page.getByTestId('debug-log')).toContainText('notify');
  // Subscribe to the control point (indications), then write "Request Control"
  await page.getByTestId('sub-00002ad9-0000-1000-8000-00805f9b34fb').click();
  await page.getByTestId('hex-00002ad9-0000-1000-8000-00805f9b34fb').fill('00');
  await page.getByTestId('write-00002ad9-0000-1000-8000-00805f9b34fb').click();
  await expect(page.getByTestId('debug-log')).toContainText('80 00 01');
  const download = page.waitForEvent('download');
  await page.getByTestId('debug-export').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^swizt-ble-.*\.json$/);
});
