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
  test.setTimeout(240_000);
  await pairSim(page);
  await page.getByRole('link', { name: 'Routen', exact: true }).click();
  await page.getByTestId('gpx-input').setInputFiles(join(process.cwd(), 'test/fixtures/seeland-loop.gpx'));
  await expect(page.getByTestId('trim-dialog')).toBeVisible();
  await expect(page.getByTestId('trim-name')).toHaveValue('Seeland Testschlaufe');
  await page.getByTestId('trim-confirm').click();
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
  // Free ride until the distance is covered. A slow machine loses ride time when it draws less than one picture
  // per second, so the test waits for the distance and not for a fixed time.
  const distance = page.getByTestId('ride-distance').locator('.value');
  await expect
    .poll(async () => Number((await distance.textContent())!.replace(',', '.')), { timeout: 120_000 })
    .toBeGreaterThan(0.2);
  const after = await simState(page);
  expect(after.mode).toBe('sim');
  expect(after.commands).toBeGreaterThan(before.commands);
  await page.keyboard.press('Escape');
  await page.getByTestId('ride-finish').click();
  await expect(page.getByTestId('summary')).toContainText('Seeland Testschlaufe');
});

test('free ride on the default route Zugersee: detailed terrain with buildings, grade × difficulty, camera', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await pairSim(page);
  await page.goto('/fahren');
  await expect(page.getByTestId('setup-route')).toHaveValue('builtin-zugersee');
  await expect(page.getByTestId('setup-route').locator('option')).not.toContainText(['Demo']);
  await page.getByTestId('setup-mode').selectOption('sim');
  await page.getByTestId('setup-start').click();
  await expect(page.getByTestId('world-canvas')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__velostubeWorld?.realTerrain ?? false), { timeout: 60_000 })
    .toBe(true);
  // Zug: the real buildings of the town around the start
  await expect
    .poll(() => page.evaluate(() => window.__velostubeWorld?.buildings ?? 0), { timeout: 60_000 })
    .toBeGreaterThan(100);
  await page.waitForTimeout(3000);
  const st = await simState(page);
  const roadGrade = Number(
    (await page.getByTestId('ride-grade').locator('.value').textContent())!.replace(',', '.'),
  );
  // default trainer difficulty 50 %
  expect(st.sim.gradePct).toBeCloseTo(roadGrade * 0.5, 0);
  const cam0 = await page.evaluate(() => window.__velostubeWorld!.camera);
  await page.keyboard.press('c');
  await expect.poll(() => page.evaluate(() => window.__velostubeWorld!.camera)).not.toBe(cam0);
  expect(errors).toEqual([]);
});

test('built-in Nods – Chasseral – Nods: real terrain, U-turn at the summit, same road back', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await pairSim(page);
  await page.getByRole('link', { name: 'Routen', exact: true }).click();
  const row = page.getByTestId('routes-list').locator('tr', { hasText: 'Nods – Chasseral – Nods' });
  await expect(row).toContainText('Hin und zurück');
  await row.click();
  await expect(page.getByTestId('route-preview')).toContainText('Nods – Chasseral – Nods');
  await expect(page.getByTestId('route-map')).toContainText('swisstopo');

  await page.goto('/fahren?route=builtin-chasseral');
  await page.getByTestId('setup-mode').selectOption('sim');
  await page.getByTestId('setup-start').click();
  await expect(page.getByTestId('world-canvas')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__velostubeWorld?.realTerrain ?? false), { timeout: 60_000 })
    .toBe(true);
  await expect
    .poll(() => page.evaluate(() => window.__velostubeWorld?.terrainTiles ?? 0), { timeout: 60_000 })
    .toBeGreaterThan(3);
  // the first picture appears only once the surroundings are there
  await expect(page.locator('.world-canvas.world-ready')).toBeVisible({ timeout: 60_000 });
  const teleport = (d: number) =>
    page.evaluate(
      (x) => (window as unknown as { __velostubeTeleport: (d: number) => void }).__velostubeTeleport(x),
      d,
    );
  const elevation = async () =>
    Number(
      ((await page.getByTestId('ride-elevation').locator('.value').textContent()) ?? '0').replace(/\D/g, ''),
    );
  // up the climb: altitude follows the real road
  await teleport(9_500);
  await expect.poll(elevation).toBeGreaterThan(1400);
  // ride through the U-turn at the summit (10.7 km)
  await teleport(10_700);
  await page.waitForTimeout(3000);
  // on the way down the world reuses the road of the way up (100 m pieces: 0–107 cover the first 10.7 km)
  await teleport(15_000);
  await expect.poll(elevation).toBeLessThan(1400);
  await expect
    .poll(() => page.evaluate(() => window.__velostubeWorld!.chunks), { timeout: 20_000 })
    .toContain(62);
  const chunks = await page.evaluate(() => window.__velostubeWorld!.chunks);
  expect(chunks.every((k) => k <= 108)).toBe(true);
  expect(errors).toEqual([]);
});

test('one-way route with a portal: at the finish the ride goes on at the start, in the next lap', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await pairSim(page);
  await page.getByRole('link', { name: 'Routen', exact: true }).click();
  const row = page.getByTestId('routes-list').locator('tr', { hasText: 'Andermatt – Oberalp – Disentis' });
  await expect(row).toContainText('Portal');
  await row.click();
  await expect(page.getByTestId('route-map')).toContainText('OpenStreetMap');

  await page.goto('/fahren?route=builtin-oberalp');
  await page.getByTestId('setup-mode').selectOption('sim');
  await page.getByTestId('setup-start').click();
  await expect(page.locator('.world-canvas.world-ready')).toBeVisible({ timeout: 90_000 });
  const elevation = async () =>
    Number(
      ((await page.getByTestId('ride-elevation').locator('.value').textContent()) ?? '0').replace(/\D/g, ''),
    );
  await page.evaluate(() =>
    (window as unknown as { __velostubeTeleport: (d: number) => void }).__velostubeTeleport(32_340),
  );
  await expect.poll(elevation).toBeLessThan(1200); // Disentis
  await expect(page.getByTestId('portal-veil')).toHaveClass(/\bon\b/, { timeout: 40_000 });
  await expect.poll(elevation).toBeGreaterThan(1400); // Andermatt
  await expect(page.getByText('Runde 2')).toBeVisible();
  await expect(page.getByTestId('portal-veil')).not.toHaveClass(/\bon\b/, { timeout: 20_000 });
  await expect(page.getByTestId('ride-route-finished')).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.__velostubeWorld!.chunks), { timeout: 20_000 })
    .toContain(0);
  expect(errors).toEqual([]);
});
