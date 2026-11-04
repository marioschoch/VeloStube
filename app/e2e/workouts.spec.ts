import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { decodeFit } from '../src/ride/fit';

function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function pairSim(page: Page) {
  await page.goto('/geraete?sim=1');
  await page.getByTestId('pair-trainer').click();
  await expect(page.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
}

test('plan a 3-minute workout, start it from home, finish, summary + FIT', async ({ page }) => {
  // The home page starts on the default route, the detailed Zugersee. Without a GPU (SwiftShader, CI) it renders
  // slowly enough that the ride clock falls behind the wall clock, so give the 3 minutes some slack.
  test.setTimeout(540_000);
  await pairSim(page);
  // Create the workout in the editor
  await page.getByRole('link', { name: 'Workouts', exact: true }).click();
  await page.getByTestId('workout-new').click();
  await expect(page.getByTestId('workout-editor')).toBeVisible();
  const id = decodeURIComponent(page.url().split('/workouts/')[1]!);
  await page.getByTestId('workout-name').fill('E2E Drei Minuten');
  await page.getByTestId('add-warmup').click();
  await page.getByTestId('add-steady').click();
  await page.getByTestId('add-cooldown').click();
  for (const i of [0, 1, 2]) await page.getByTestId(`dur-${i}`).fill('1:00');
  await expect(page.getByTestId('editor-duration')).toHaveText('3:00');
  await expect(page.getByText('Gespeichert')).toBeVisible();

  // Plan it for today by drag & drop
  await page.getByRole('link', { name: 'Kalender', exact: true }).click();
  await page.getByTestId(`palette-${id}`).dragTo(page.getByTestId(`day-${today()}`));
  await expect(page.getByTestId(`day-${today()}`)).toContainText('E2E Drei Minuten');

  // Start from the home page
  await page.getByRole('link', { name: 'Start', exact: true }).click();
  await expect(page.getByTestId('today-card')).toContainText('E2E Drei Minuten');
  await page.getByTestId('today-start').click();
  await expect(page.getByTestId('workout-panel')).toBeVisible();
  await expect(page.getByTestId('ride-mode')).toContainText('ERG');
  await expect(page.getByTestId('workout-done')).toBeVisible({ timeout: 420_000 });

  await page.keyboard.press('Escape');
  await page.getByTestId('ride-finish').click();
  await expect(page.getByTestId('summary')).toBeVisible();
  await expect(page.getByTestId('sum-duration')).toContainText(/3:0\d/);
  const dl = page.waitForEvent('download');
  await page.getByTestId('download-fit').click();
  const fit = decodeFit(new Uint8Array(readFileSync((await (await dl).path())!)));
  expect(fit.ok).toBe(true);
  // interval auto-laps
  expect(fit.messages.lapMesgs!.length).toBeGreaterThanOrEqual(3);

  await page.getByRole('link', { name: 'Kalender', exact: true }).click();
  await expect(page.getByTestId(`day-${today()}`).locator('[data-status="done"]')).toBeVisible();
});

test('a completed ramp test sets the FTP automatically', async ({ page }) => {
  test.setTimeout(240_000);
  await pairSim(page);
  await page.goto('/fahren?workout=tpl-ramp-test');
  await page.getByTestId('setup-stage').selectOption('workout');
  await page.getByTestId('setup-start').click();
  await expect(page.getByTestId('workout-panel')).toBeVisible();
  await page.getByTestId('workout-skip').click(); // skip the 5-min warm-up
  await expect(page.getByTestId('workout-target')).toHaveText('100');
  // ride the first step(s) long enough for a 1-min best, then let the cadence collapse
  await page.waitForTimeout(75_000);
  await page.getByTestId('sim-cadence').fill('30');
  await expect(page.getByTestId('workout-done')).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Escape');
  await page.getByTestId('ride-finish').click();
  const result = page.getByTestId('ftp-result');
  await expect(result).toBeVisible();
  await expect(result).toContainText(/Neue FTP: \d+ W/);
  await expect(result).toContainText('bisher 250 W');
  const ftp = (await result.locator('h2').textContent())!.match(/(\d+) W/)![1]!;
  // applied without a confirmation, and it is what the settings show (read-only)
  await page.goto('/einstellungen');
  await expect(page.getByTestId('set-ftp')).toContainText(`${ftp} W`);
  await expect(page.getByTestId('set-ftp')).toContainText('aus FTP-Test');
  await expect(page.getByTestId('settings-profile').locator('input[type="number"]')).toHaveCount(1); // weight only
});
