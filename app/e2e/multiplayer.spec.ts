import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Two browser contexts against `wrangler dev` (SPEC §15/§16 P7). Run with:
 *   VELOSTUBE_E2E_WORKER=1 pnpm e2e e2e/multiplayer.spec.ts
 * Uses the dev-only login (DEV_LOGIN=1, localhost only) instead of Strava.
 */
test.skip(process.env.VELOSTUBE_E2E_WORKER !== '1', 'needs wrangler dev (VELOSTUBE_E2E_WORKER=1)');

async function rider(browser: Browser, name: string): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 1400, height: 850 },
    storageState: 'e2e/.auth/onboarded.json',
  });
  const page = await ctx.newPage();
  await page.goto('/geraete?sim=1');
  await page.getByTestId('pair-trainer').click();
  await expect(page.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
  const res = await page.request.post('/api/auth/dev-login', { data: { name } });
  expect(res.ok()).toBe(true);
  return page;
}

test('two riders: both visible, draft > 0 for the one behind', async ({ browser }) => {
  test.setTimeout(180_000);
  const host = await rider(browser, 'Anna');
  const guest = await rider(browser, 'Beat');

  await host.goto('/gruppenfahrt');
  await host.getByTestId('room-create').click();
  await expect(host.getByTestId('lobby')).toBeVisible();
  const code = (await host.getByTestId('room-code').textContent())!.trim();
  expect(code).toMatch(/^[A-Z2-9]{6}$/);

  await guest.goto(`/join/${code}`);
  await expect(guest.getByTestId('lobby-Anna')).toBeVisible();
  await expect(host.getByTestId('lobby-Beat')).toBeVisible();
  await guest.getByTestId('lobby-ready').check();
  await expect(host.getByTestId('lobby-Beat')).toContainText('Bereit');

  await host.getByTestId('lobby-start').click();
  await expect(guest.getByTestId('lobby-countdown')).toBeVisible();
  await expect(host.getByTestId('ride-screen')).toBeVisible({ timeout: 20_000 });
  await expect(guest.getByTestId('ride-screen')).toBeVisible({ timeout: 20_000 });

  // Host rides harder, guest falls in behind.
  await host.getByTestId('sim-power').fill('260');
  await guest.getByTestId('sim-power').fill('150');

  // both riders visible to each other
  await expect(host.getByTestId('rider-list')).toContainText('Beat');
  await expect(guest.getByTestId('rider-list')).toContainText('Anna');

  // the rider behind gets drafting when the gap is within 1.5–8 m
  await expect(guest.getByTestId('draft-badge')).toBeVisible({ timeout: 45_000 });
  if (process.env.SHOT_DIR) await guest.screenshot({ path: `${process.env.SHOT_DIR}/multiplayer-guest.png` });
  const txt = await guest.getByTestId('draft-badge').textContent();
  expect(Number(/(\d+)\s*%/.exec(txt!)![1])).toBeGreaterThan(0);
  // the rider ahead sees the other one behind (negative gap)
  await expect(host.getByTestId('rider-Beat')).toContainText('−');

  await host.context().close();
  await guest.context().close();
});
