import { expect, test } from '@playwright/test';

// A brand-new browser: nothing stored yet.
test.use({ storageState: { cookies: [], origins: [] } });

test('the FTP is asked once at the first start and is read-only afterwards', async ({ page }) => {
  await page.goto('/?sim=1');
  await page.getByTestId('landing-start').click();
  await expect(page.getByTestId('onboarding')).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);

  await page.getByTestId('onboarding-ftp').fill('20');
  await page.getByTestId('onboarding-submit').click();
  await expect(page.getByTestId('onboarding')).toContainText('zwischen 50 und 600 W');

  await page.getByTestId('onboarding-ftp').fill('231');
  await page.getByTestId('onboarding-weight').fill('68');
  await expect(page.getByTestId('onboarding')).toContainText('3.40 W/kg');
  await page.getByTestId('onboarding-submit').click();
  await expect(page.getByRole('navigation')).toBeVisible();
  await expect(page.getByTestId('topbar-rider')).toContainText('FTP 231 W');

  // not asked again
  await page.reload();
  await expect(page.getByTestId('onboarding')).toHaveCount(0);
  await expect(page.getByTestId('landing')).toHaveCount(0);

  // settings: FTP is shown, not editable; the bike is fixed; no gear/wheel/draft options
  await page.goto('/einstellungen');
  await expect(page.getByTestId('set-ftp')).toContainText('231 W');
  await expect(page.getByTestId('settings-profile').locator('input[type="number"]')).toHaveCount(1);
  await expect(page.getByTestId('set-weight')).toHaveValue('68');
  const bike = page.getByTestId('settings-bike');
  await expect(bike).toContainText('7.2 kg');
  await expect(bike).toContainText('0.36 m²');
  await expect(bike.locator('input')).toHaveCount(0);
  await expect(page.getByTestId('set-chainring')).toHaveCount(0);
  await expect(page.getByTestId('start-ramp-test')).toBeVisible();
});
