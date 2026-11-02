import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

type SimState = { mode: string; sim: { gradePct: number }; commands: number };
const simState = (page: Page) =>
  page.evaluate(() => (window as unknown as { __velostubeSim: () => SimState }).__velostubeSim());

async function pairSim(page: Page) {
  await page.goto('/geraete?sim=1');
  await page.getByTestId('pair-trainer').click();
  await expect(page.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
}

test('import a GPX fixture and free-ride it in SIM mode (trainer gets grade updates)', async ({ page }) => {
  test.setTimeout(180_000);
  await pairSim(page);
  await page.getByRole('link', { name: 'Routen', exact: true }).click();
  await page.getByTestId('gpx-input').setInputFiles(join(process.cwd(), 'test/fixtures/seeland-loop.gpx'));
  await expect(page.getByTestId('routes-list')).toContainText('Seeland Testschlaufe', { timeout: 60_000 });
  await expect(page.getByTestId('route-preview')).toContainText('Seeland Testschlaufe');
  await expect(page.getByTestId('route-map').locator('.leaflet-tile-pane')).toBeAttached();
  await expect(page.getByTestId('route-map')).toContainText('swisstopo');

  const row = page.getByTestId('routes-list').locator('tr', { hasText: 'Seeland Testschlaufe' });
  await row.getByRole('link', { name: 'Losfahren' }).click();
  await page.getByTestId('setup-mode').selectOption('sim');
  await page.getByTestId('setup-start').click();
  await expect(page.getByTestId('world-canvas')).toBeVisible();
  await expect(page.getByTestId('minimap')).toBeVisible();
  await expect(page.getByTestId('ride-profile')).toBeVisible();
  const before = await simState(page);
  // free ride for one minute
  await page.waitForTimeout(60_000);
  const after = await simState(page);
  expect(after.mode).toBe('sim');
  expect(after.commands).toBeGreaterThan(before.commands);
  const dist = Number(
    (await page.getByTestId('ride-distance').locator('.value').textContent())!.replace(',', '.'),
  );
  expect(dist).toBeGreaterThan(0.2);
  await page.keyboard.press('Escape');
  await page.getByTestId('ride-finish').click();
  await expect(page.getByTestId('summary')).toContainText('Seeland Testschlaufe');
});

test('free ride on the demo route: grade follows terrain × difficulty, camera toggles', async ({ page }) => {
  test.setTimeout(120_000);
  await pairSim(page);
  await page.goto('/fahren');
  await expect(page.getByTestId('setup-route')).toHaveValue('demo-emmental');
  await page.getByTestId('setup-mode').selectOption('sim');
  await page.getByTestId('setup-start').click();
  await expect(page.getByTestId('world-canvas')).toBeVisible();
  await page.waitForTimeout(5000);
  const st = await simState(page);
  const roadGrade = Number(
    (await page.getByTestId('ride-grade').locator('.value').textContent())!.replace(',', '.'),
  );
  // default trainer difficulty 50 %
  expect(st.sim.gradePct).toBeCloseTo(roadGrade * 0.5, 0);
  const cam0 = await page.evaluate(() => window.__velostubeWorld!.camera);
  await page.keyboard.press('c');
  await expect.poll(() => page.evaluate(() => window.__velostubeWorld!.camera)).not.toBe(cam0);
});
