import { expect, test } from '@playwright/test';

/**
 * Headless benchmark proxy (SPEC §16 P4): 1080p, quality "low", default route (Zugersee, detailed terrain), real GPU via ANGLE/Metal when
 * available (Intel Mac). Asserts ≥ 55 fps average. If only SwiftShader is available, the test reports the
 * CPU frame budget instead and is skipped (software rasterisation says nothing about a real GPU).
 */
test.use({
  channel: 'chromium',
  viewport: { width: 1920, height: 1080 },
  launchOptions: {
    args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'],
  },
});

test('3D world holds ≥ 55 fps at 1080p on "low"', async ({ page }) => {
  test.setTimeout(240_000); // without a GPU the world loads slowly before the test can skip itself
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl ? String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : 'none';
  });
  console.log('WebGL renderer:', renderer);
  await page.goto('/geraete?sim=1');
  await page.getByTestId('pair-trainer').click();
  await expect(page.getByTestId('device-trainer').getByText('Verbunden')).toBeVisible();
  await page.goto('/fahren');
  await page.getByTestId('setup-start').click();
  await expect(page.getByTestId('world-canvas')).toBeVisible();
  // everything around the start is built and the picture has faded in
  await page.waitForFunction(() => window.__velostubeWorld?.ready ?? false, null, {
    timeout: 60_000,
  });
  await page.waitForTimeout(3000);
  const samples: { fps: number; frameMs: number }[] = [];
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(1000);
    samples.push(
      await page.evaluate(() => ({
        fps: window.__velostubeWorld!.fps,
        frameMs: window.__velostubeWorld!.frameMs,
      })),
    );
  }
  const info = await page.evaluate(() => window.__velostubeWorld!.info());
  const avg = samples.reduce((s, x) => s + x.fps, 0) / samples.length;
  const cpu = samples.reduce((s, x) => s + x.frameMs, 0) / samples.length;
  const quality = await page.evaluate(() => window.__velostubeWorld!.quality);
  console.log(
    `quality=${quality} avg fps=${avg.toFixed(1)} min=${Math.min(...samples.map((s) => s.fps)).toFixed(1)} cpu=${cpu.toFixed(2)} ms`,
    JSON.stringify(info),
  );
  test.skip(/SwiftShader/i.test(renderer), `No GPU in this environment (CPU frame ${cpu.toFixed(2)} ms)`);
  expect(quality).toBe('low');
  expect(avg).toBeGreaterThanOrEqual(55);
});
