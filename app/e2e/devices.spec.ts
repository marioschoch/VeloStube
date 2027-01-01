import { devices, expect, test } from '@playwright/test';
import { ONBOARDED_STATE } from './global-setup';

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

test('a spin bike that only knows resistance levels holds a target power', async ({ page }) => {
  await page.goto('/geraete?sim=1&simTrainer=ftms-level');
  await page.getByTestId('pair-trainer').click();
  await expect(page.getByTestId('trainer-control')).toContainText('Widerstandsstufe');
  await page.getByTestId('sim-mode').selectOption('cadence');
  await page.getByTestId('manual-erg').fill('220');
  await page.getByTestId('manual-erg-apply').click();
  await expect(page.getByTestId('hud-power').locator('.value')).toHaveText(/^(20\d|21\d|22\d|23\d)$/, {
    timeout: 40_000,
  });
});

test('speed and cadence sensor, and a second controller place', async ({ page }) => {
  await page.goto('/geraete?sim=1');
  await page.getByTestId('pair-trainer').click();
  await page.getByTestId('pair-cadence').click();
  await expect(page.getByTestId('device-cadence').getByText('Verbunden')).toBeVisible();
  await expect(page.getByTestId('device-speed')).toBeVisible();
  await expect(page.getByTestId('device-click2')).toBeVisible();
});

test.describe('without Bluetooth in the browser', () => {
  const noBluetooth = () =>
    Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true });

  test('a desktop browser is pointed to Chrome or Edge', async ({ page }) => {
    await page.addInitScript(noBluetooth);
    await page.goto('/geraete?sim=0');
    await expect(page.getByTestId('bluetooth-help')).toContainText('Chrome');
    await expect(page.getByTestId('pair-trainer')).toBeDisabled();
  });

  test('an iPad gets the way with the Safari extension, and notices when Bluetooth appears', async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      ...devices['iPad Pro 11'],
      baseURL: baseURL!,
      storageState: ONBOARDED_STATE,
    });
    const page = await context.newPage();
    await page.addInitScript(noBluetooth);
    await page.goto('/geraete?sim=0');
    await expect(page.getByTestId('bluetooth-help-ios')).toContainText('beacio');
    await expect(page.getByTestId('bluetooth-help-ios')).toContainText('Bluefy');
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'bluetooth', {
        value: { requestDevice: () => Promise.reject(new Error('x')) },
        configurable: true,
      }),
    );
    await expect(page.getByTestId('bluetooth-help-ios')).toBeHidden();
    await expect(page.getByTestId('pair-trainer')).toBeEnabled();
    await context.close();
  });
});
