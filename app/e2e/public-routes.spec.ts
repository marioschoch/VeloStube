import { expect, test, type Browser, type Page } from '@playwright/test';
import { join } from 'node:path';

/**
 * GPX import with a trimmed start → real terrain built in the browser (live swisstopo) → proposal → the
 * admin approves it → every rider sees and rides it with the real terrain (SPEC §8.5). Run with:
 *   VELOSTUBE_E2E_WORKER=1 pnpm e2e e2e/public-routes.spec.ts
 * dev:e2e makes the dev-login user "Admin" (dev:admin) the admin.
 */
test.skip(process.env.VELOSTUBE_E2E_WORKER !== '1', 'needs wrangler dev (VELOSTUBE_E2E_WORKER=1)');

async function rider(browser: Browser, name: string): Promise<Page> {
  const ctx = await browser.newContext({ storageState: 'e2e/.auth/onboarded.json' });
  const page = await ctx.newPage();
  await page.goto('/');
  const res = await page.request.post('/api/auth/dev-login', { data: { name } });
  expect(res.ok()).toBe(true);
  return page;
}

/** Withdraws public routes left by earlier runs: the same import would be hidden behind them (one route per GPX). */
async function withdrawSeeland(admin: Page): Promise<void> {
  const res = await admin.request.get('/api/admin/route-submissions?status=approved');
  const { submissions } = (await res.json()) as { submissions: { id: string; name: string }[] };
  for (const s of submissions.filter((x) => x.name.startsWith('Seeland ')))
    await admin.request.post(`/api/admin/route-submissions/${s.id}/decision`, {
      data: { action: 'withdraw', reason: 'E2E cleanup' },
    });
}

test('propose a trimmed route with real terrain, approve it, ride it as a public route', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const admin = await rider(browser, 'Admin');
  await withdrawSeeland(admin);
  const errors: string[] = [];
  const rita = await rider(browser, `Rita ${Date.now() % 100000}`);
  rita.on('pageerror', (e) => errors.push(e.message));
  await rita.goto('/routen');
  await rita.getByTestId('gpx-input').setInputFiles(join(process.cwd(), 'test/fixtures/seeland-loop.gpx'));
  await expect(rita.getByTestId('trim-dialog')).toBeVisible();
  await expect(rita.getByTestId('trim-map').locator('.leaflet-tile-pane')).toBeAttached();
  // cut 500 m off the start (privacy)
  await rita.getByTestId('trim-start').fill('500');
  await expect(rita.getByTestId('trim-dialog')).toContainText(/0[.,]50 km/);
  const name = `Seeland ${Date.now() % 100000}`;
  await rita.getByTestId('trim-name').fill(name);
  await rita.getByTestId('trim-confirm').click();
  const row = rita.getByTestId('routes-list').locator('tr', { hasText: name });
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row).toContainText('Einweg');
  // the terrain is built right after the import
  await expect(row).toContainText('Echte Landschaft', { timeout: 420_000 });

  await rita.getByTestId('propose-name').fill(`${name} öffentlich`);
  await rita.getByTestId('propose-send').click();
  await expect(rita.getByTestId('propose-panel')).toContainText('wartet', { timeout: 30_000 });

  await admin.goto('/admin/routen');
  await expect(admin.getByTestId('nav-admin')).toBeVisible();
  await admin
    .getByTestId('admin-list')
    .locator('tr', { hasText: `${name} öffentlich` })
    .click();
  await expect(admin.getByTestId('admin-review')).toContainText('Landschaft lesbar', { timeout: 30_000 });
  await expect(admin.getByTestId('admin-review')).toContainText(/[1-9]\d* Häuser/);
  await admin.getByTestId('admin-approve').click();
  await expect(admin.getByTestId('admin-list').locator('tr', { hasText: `${name} öffentlich` })).toHaveCount(
    0,
  );

  // any rider: listed as public route, ridden with the real terrain
  const beat = await rider(browser, `Beat ${Date.now() % 100000}`);
  await beat.goto('/geraete?sim=1');
  await beat.getByTestId('pair-trainer').click();
  await expect(beat.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
  await beat.getByRole('link', { name: 'Routen', exact: true }).click();
  const pub = beat.getByTestId('routes-list').locator('tr', { hasText: `${name} öffentlich` });
  await expect(pub).toContainText('Für alle', { timeout: 30_000 });
  await pub.getByRole('link', { name: 'Losfahren' }).click();
  await beat.getByTestId('setup-mode').selectOption('sim');
  await beat.getByTestId('setup-start').click();
  await expect(beat.getByTestId('world-canvas')).toBeVisible();
  await expect
    .poll(() => beat.evaluate(() => window.__velostubeWorld?.realTerrain ?? false), { timeout: 60_000 })
    .toBe(true);
  expect(errors).toEqual([]);

  // once public, Rita's own copy is replaced by it: no delete button any more
  // (routing disables the HTTP cache: the list is cached for a minute)
  await rita.route('**/api/public-routes', (r) => r.continue());
  await rita.reload();
  const mine = rita.getByTestId('routes-list').locator('tr', { hasText: name });
  await expect(mine).toHaveCount(1);
  await expect(mine).toContainText('Für alle');
  await expect(mine.getByRole('button', { name: /löschen/ })).toHaveCount(0);
  await withdrawSeeland(admin);
});
