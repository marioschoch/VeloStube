import { expect, test, type Page } from '@playwright/test';

const noSidewaysScroll = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    )
    .toBeLessThanOrEqual(0);

test.describe('a new visitor', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('sees the landing page, changes route, weather and language', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Die Strasse kommt in die Stube.');

    const chasseral = page.getByRole('button', { name: /Chasseral/ });
    await chasseral.click();
    await expect(chasseral).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { level: 2, name: /Chasseral/ })).toBeVisible();

    await page.getByTestId('weather-snow').click();
    await expect(page.getByTestId('weather-snow')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.weather-pictures img.on')).toHaveAttribute('src', /snow/);
    await expect(page.locator('.weather-pictures img.on')).toHaveJSProperty('complete', true);

    // the chosen language stays for the first question and for the profile created there
    await page.getByTestId('landing-language').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The road comes to your living room.');
    await page.getByTestId('landing-start').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('What is your FTP?');
    await page.getByTestId('onboarding-ftp').fill('240');
    await page.getByTestId('onboarding-submit').click();
    await expect(page.getByRole('link', { name: 'Home', exact: true })).toBeVisible();
  });

  test('fits on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/');
    await expect(page.getByTestId('landing-start')).toBeInViewport();
    await noSidewaysScroll(page);
  });
});

test('the hub starts the route chosen on the signpost and remembers it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Chasseral/ }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: /Chasseral/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('featured-ride').click();
  await expect(page.getByTestId('setup-route').locator('option:checked')).toContainText('Chasseral');
});

test('on a phone the menu opens and leads to another page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await noSidewaysScroll(page);
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('link', { name: 'Workouts', exact: true }).click();
  await expect(page).toHaveURL(/workouts/);
  await expect(page.getByRole('heading', { level: 1, name: 'Workouts' })).toBeVisible();
});

test('the landing page stays reachable for riders with a profile', async ({ page }) => {
  await page.goto('/willkommen');
  await page.getByTestId('landing-start-top').click();
  await expect(page.getByTestId('topbar-rider')).toBeVisible();
});
