import { devices, expect, test } from '@playwright/test';
import { ONBOARDED_STATE } from './global-setup';

/** A whole ride with nothing but taps, on the screens people put on their handlebars. */
for (const name of ['iPhone 15', 'iPhone 15 landscape', 'iPad Pro 11', 'iPad Pro 11 landscape']) {
  test(`${name}: pair, ride, shift, pause and finish by touch`, async ({ browser, baseURL }) => {
    test.setTimeout(180_000);
    const { defaultBrowserType: _, ...device } = devices[name]!;
    const context = await browser.newContext({ ...device, baseURL: baseURL!, storageState: ONBOARDED_STATE });
    const page = await context.newPage();
    await page.goto('/geraete?sim=1');
    await page.getByTestId('pair-trainer').tap();
    await expect(page.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
    await page.goto('/fahren');
    await page.getByTestId('setup-mode').selectOption('vs');
    await page.getByTestId('setup-stage').selectOption('workout');
    await page.getByTestId('setup-start').tap();

    const gear = page.getByTestId('gear-value');
    await expect(gear).toBeVisible();
    const g0 = Number(await gear.textContent());
    await page.getByTestId('touch-shiftUp').tap();
    await expect(gear).toHaveText(String(g0 + 1));
    await page.getByTestId('touch-shiftDown').tap();
    await expect(gear).toHaveText(String(g0));

    // Nothing lies outside the screen or over another control.
    const view = page.viewportSize()!;
    const boxes: { id: string; x: number; y: number; width: number; height: number }[] = [];
    for (const id of ['ride-hud', 'touch-controls', 'gear-hud', 'ride-menu-open']) {
      const b = (await page.getByTestId(id).boundingBox())!;
      expect(b.x, id).toBeGreaterThanOrEqual(0);
      expect(b.y, id).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, id).toBeLessThanOrEqual(view.width);
      expect(b.y + b.height, id).toBeLessThanOrEqual(view.height);
      for (const o of boxes)
        expect(
          b.x + b.width <= o.x || o.x + o.width <= b.x || b.y + b.height <= o.y || o.y + o.height <= b.y,
          `${id} over ${o.id}`,
        ).toBe(true);
      boxes.push({ id, ...b });
    }

    await page.getByTestId('touch-pause').tap();
    await expect(page.getByTestId('ride-paused')).toBeVisible();
    await page.getByTestId('ride-paused').getByRole('button').tap();
    await expect(page.getByTestId('ride-paused')).toBeHidden();
    await page.waitForTimeout(3000);
    await page.getByTestId('ride-menu-open').tap();
    await page.getByTestId('ride-finish').tap();
    await page.waitForURL(/\/fahrten\//);
    await context.close();
  });
}

test('no page is wider than a small phone', async ({ browser, baseURL }) => {
  const { defaultBrowserType: _, ...device } = devices['iPhone 15']!;
  const context = await browser.newContext({
    ...device,
    viewport: { width: 360, height: 700 },
    baseURL: baseURL!,
    storageState: ONBOARDED_STATE,
  });
  const page = await context.newPage();
  for (const [path, shown] of [
    ['/fahren', 'setup-start'],
    ['/routen', 'routes-list'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByTestId(shown)).toBeVisible();
    // the route names arrive a moment after the page
    await expect(page.getByText('Grosse Scheidegg').first()).toBeAttached();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(361);
  }
  await context.close();
});
