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
  expect(file.suggestedFilename()).toMatch(/^velostube-ble-.*\.json$/);
});

test('pair a simulated Tacx over FE-C and drive ERG + SIM', async ({ page }) => {
  await page.goto('/geraete?sim=1&simTrainer=fec');
  await page.getByTestId('pair-trainer').click();
  const card = page.getByTestId('device-trainer');
  await expect(card.getByText('Verbunden')).toBeVisible();
  await expect(card).toContainText('SIM Tacx Flux (FE-C) · FE-C');
  await expect(page.getByTestId('sim-trainer-protocol')).toBeDisabled();
  await page.getByTestId('manual-erg').fill('260');
  await page.getByTestId('manual-erg-apply').click();
  await expect(page.getByTestId('hud-power').locator('.value')).toHaveText(/^(25\d|26\d)$/, {
    timeout: 10_000,
  });
  await page.getByTestId('manual-grade').fill('6');
  await page.getByTestId('manual-grade-apply').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = (
          window as unknown as { __velostubeSim: () => { mode: string; sim: { gradePct: number } } }
        ).__velostubeSim();
        return `${s.mode} ${s.sim.gradePct.toFixed(1)}`;
      }),
    )
    .toMatch(/^sim [1-6]\.\d$/);
  // The FE-C log on the Devices page shows the ANT frames that went out.
  await expect(card).toContainText('a4 09 4f 05');
});
