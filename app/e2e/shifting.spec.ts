import { expect, test, type Page } from '@playwright/test';

type SimState = { mode: string; sim: { gradePct: number }; commands: number; power: number };
const sim = (page: Page) =>
  page.evaluate(() => (window as unknown as { __velostubeSim: () => SimState }).__velostubeSim());
const gear = async (page: Page) => Number(await page.getByTestId('gear-value').textContent());

async function pairTrainer(page: Page) {
  await page.goto('/geraete?sim=1');
  await page.getByTestId('pair-trainer').click();
  await expect(page.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
}

/** Virtual gears can only be chosen with a connected Zwift Click. */
async function pairClick(page: Page) {
  await page.getByTestId('pair-click').click();
  await expect(page.getByTestId('device-click').getByText('Verbunden')).toBeVisible();
}

async function startVsRide(page: Page) {
  await page.goto('/fahren');
  await page.getByTestId('setup-mode').selectOption('vs');
  // The shifting chain is under test, not the 3D world: without a GPU (SwiftShader, CI) the world's frames delay
  // every timer and the 0.5 s latency would measure the software renderer.
  await page.getByTestId('setup-stage').selectOption('workout');
  await page.getByTestId('setup-start').click();
  await expect(page.getByTestId('gear-hud')).toBeVisible();
  // constant-cadence rider: the trainer load decides the power
  await page.getByTestId('sim-mode').selectOption('cadence');
  await page.locator('body').click({ position: { x: 800, y: 600 } });
}

test('keyboard shifting in VS: gear changes, trainer gets the new grade within 0.5 s, power follows', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto('/einstellungen?sim=1');
  await page.getByTestId('set-vs-debug').check();
  await page.getByTestId('set-click').check();
  await pairTrainer(page);
  await pairClick(page);
  await startVsRide(page);
  await expect(page.getByTestId('vs-debug')).toContainText('g_send');
  await page.waitForTimeout(6000);
  const g0 = await gear(page);
  const p0 = (await sim(page)).power;
  const grade0 = (await sim(page)).sim.gradePct;
  await page.keyboard.press('ArrowRight');
  const t0 = Date.now();
  await expect
    .poll(async () => (await sim(page)).sim.gradePct, { intervals: [25], timeout: 2000 })
    .not.toBe(grade0);
  expect(Date.now() - t0).toBeLessThan(500);
  // human taps (key held ~50 ms, ~100 ms apart): flips inside the 30 ms debounce merge into one (SPEC §5.1)
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(100);
    await page.keyboard.press('ArrowRight', { delay: 50 });
  }
  // the HUD shows the published ride view, which lags the shifter by up to one refresh
  await expect.poll(() => gear(page)).toBe(g0 + 4);
  await page.waitForTimeout(4000);
  expect((await sim(page)).power).toBeGreaterThan(p0 * 1.15);
  // hold ← : auto-repeat shifts several gears
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(1000);
  await page.keyboard.up('ArrowLeft');
  await expect.poll(() => gear(page)).toBeLessThanOrEqual(g0 + 4 - 4);
});

test('Zwift Click behind the flag: encrypted handshake with the simulated Click, buttons shift', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto('/einstellungen?sim=1');
  await page.getByTestId('set-click').check();
  await page.getByTestId('set-click-encrypted').check();
  await pairTrainer(page);
  await pairClick(page);
  await expect(page.getByTestId('device-click')).toContainText(/Click v1.*verschlüsselt/i);
  await expect(page.getByTestId('button-mapping')).toContainText('click.plus');
  await startVsRide(page);
  await page.waitForTimeout(2000);
  const g0 = await gear(page);
  await page.getByTestId('sim-click-plus').click();
  await expect.poll(() => gear(page)).toBe(g0 + 1);
  await page.getByTestId('sim-click-plus').click();
  await expect.poll(() => gear(page)).toBe(g0 + 2);
  await page.getByTestId('sim-click-minus').click();
  await expect.poll(() => gear(page)).toBe(g0 + 1);
});
