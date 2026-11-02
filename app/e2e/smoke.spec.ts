import { expect, test } from '@playwright/test';

test('app shell renders with German navigation', async ({ page }) => {
  await page.goto('/?sim=1');
  await expect(page.getByRole('navigation')).toBeVisible();
  for (const label of [
    'Start',
    'Fahren',
    'Geräte',
    'Workouts',
    'Kalender',
    'Routen',
    'Fahrten',
    'Einstellungen',
  ]) {
    await expect(page.getByRole('link', { name: label, exact: true })).toBeVisible();
  }
  await page.getByRole('link', { name: 'Einstellungen', exact: true }).click();
  await expect(page).toHaveURL(/einstellungen/);
});
