import { expect, test } from '@playwright/test';

test('first-steps card guides a new user and can be hidden', async ({ page }) => {
  await page.goto('/?sim=1');
  const card = page.getByTestId('first-steps');
  await expect(card).toBeVisible();
  // the FTP was entered at the first start
  await expect(card.locator('li.done')).toHaveCount(1);
  await card.getByRole('link', { name: /Trainer koppeln/ }).click();
  await page.getByTestId('pair-trainer').click();
  await expect(page.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
  await page.getByRole('link', { name: 'Start', exact: true }).click();
  await expect(card.locator('li.done')).toHaveCount(2);
  await card.getByRole('button', { name: 'Ausblenden' }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('today-card')).toBeVisible();
  await expect(page.getByTestId('first-steps')).toHaveCount(0);
});

test('ride menu: difficulty + graphics quality apply live, discarding needs a confirmation', async ({
  page,
}) => {
  await page.goto('/geraete?sim=1');
  await page.getByTestId('pair-trainer').click();
  await expect(page.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
  await page.goto('/fahren');
  await page.getByTestId('setup-mode').selectOption('sim');
  await page.getByTestId('setup-start').click();
  await expect(page.getByTestId('ride-screen')).toBeVisible();
  await expect(page.getByTestId('fps-badge')).toBeVisible({ timeout: 15_000 });

  await page.keyboard.press('Escape');
  const menu = page.getByTestId('ride-menu');
  await expect(menu).toBeVisible();
  await menu.getByTestId('ride-difficulty').fill('100');
  await expect(menu).toContainText('Trainer-Schwierigkeit (%): 100 %');
  await menu.getByTestId('ride-quality').selectOption('medium');
  await expect.poll(() => page.evaluate(() => window.__velostubeWorld?.quality)).toBe('medium');
  await expect(page.getByTestId('fps-badge')).toContainText('Mittel');

  // One click is not enough to throw a ride away.
  await menu.getByTestId('ride-discard').click();
  await expect(page.getByTestId('ride-screen')).toBeVisible();
  await menu.getByTestId('ride-discard-confirm').click();
  await expect(page).toHaveURL(/\/fahren$/);

  // Settings changed in the menu are persisted.
  await page.goto('/einstellungen');
  await expect(page.getByTestId('set-difficulty')).toHaveValue('100');
});
