/**
 * Pictures of the 3D world for the landing page and the hub (app/src/ui/media/*.webp), taken in the lab page.
 *
 *   node scripts/build-site-pictures.mjs                 # all of them (takes a while without a graphics card)
 *   node scripts/build-site-pictures.mjs group ride      # only some
 *   node scripts/build-site-pictures.mjs --draft /tmp/x  # small versions into another folder, to try out views
 *
 * Every view is a query for app/lab/world.html: route, distance, weather, and a camera relative to the rider.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'app');
const require = createRequire(join(APP, 'package.json'));

const LAKE = 'route=zugersee&d=12000&others=2&x=-4.6&y=1.75&z=3.4&yaw=27&pitch=1&fov=52';
const GROUP = 'weather=sunny&others=4&x=-3.2&y=1.7&z=6.5&yaw=15&pitch=5&fov=52';
/** name → [query, width, height, also a small version] */
const PICTURES = {
  zugersee: ['route=zugersee&d=15400&weather=sunny&others=5&x=-3.2&y=1.5&z=6.4&yaw=15&pitch=5&fov=50', 2200, 1238, true],
  chasseral: ['route=chasseral&d=12300&weather=sunny&others=3&x=-3.2&y=1.9&z=6.5&yaw=17&pitch=4&fov=52', 2200, 1238, true],
  'zuerich-wm': [`route=zuerich-wm&d=745&${GROUP}`, 2200, 1238, true],
  lavaux: ['route=lavaux&d=18125&weather=sunny&others=4&x=3.2&y=1.7&z=6.5&yaw=-12&pitch=5&fov=52', 2200, 1238, true],
  'lugano-morcote': [`route=lugano-morcote&d=9790&${GROUP}`, 2200, 1238, true],
  'lac-de-joux': [`route=lac-de-joux&d=11170&${GROUP}`, 2200, 1238, true],
  'albis-buchenegg': [`route=albis-buchenegg&d=10915&${GROUP}`, 2200, 1238, true],
  appenzell: [`route=appenzell&d=95&${GROUP}`, 2200, 1238, true],
  bruenig: [`route=bruenig&d=17520&${GROUP}`, 2200, 1238, true],
  oberalp: [`route=oberalp&d=10915&${GROUP}`, 2200, 1238, true],
  'weissenstein-balmberg': [`route=weissenstein-balmberg&d=34155&${GROUP}`, 2200, 1238, true],
  'grosse-scheidegg': [`route=grosse-scheidegg&d=17690&${GROUP}`, 2200, 1238, true],
  own: ['route=hills&d=6200&weather=sunny&others=1&x=-3.2&y=1.8&z=6.5&yaw=8&pitch=4&fov=52', 2200, 1238, true],
  group: ['route=zugersee&d=12000&weather=evening&others=6&x=-4&y=1.5&z=-22&yaw=150&pitch=-1&fov=40', 1800, 1012, false],
  'weather-sunny': [`${LAKE}&weather=sunny`, 1800, 900, false],
  'weather-evening': [`${LAKE}&weather=evening`, 1800, 900, false],
  'weather-rain': [`${LAKE}&weather=rain`, 1800, 900, false],
  'weather-fog': [`${LAKE}&weather=fog`, 1800, 900, false],
  'weather-snow': [`${LAKE}&weather=snow`, 1800, 900, false],
}; // prettier-ignore

/** The real ride screen (app with the simulator) at this distance of the default route. */
const RIDE_AT_M = 8330;

const args = process.argv.slice(2);
const at = args.indexOf('--draft');
const draft = at >= 0 ? args.splice(at, 2)[1] : null;
const out = draft ?? join(APP, 'src/ui/media');
mkdirSync(out, { recursive: true });
const extra = args.filter((a) => a.includes('=')); // name=query…: a view that is not in the list (drafts)
const wanted = args.filter((a) => !a.includes('='));
const jobs = [
  ...Object.entries(PICTURES).filter(([n]) => (wanted.length ? wanted.includes(n) : !extra.length)),
  ...extra.map((a) => [a.slice(0, a.indexOf('=')), [a.slice(a.indexOf('=') + 1), 960, 540, false]]),
];

const { createServer } = await import(pathToFileURL(join(APP, 'node_modules/vite/dist/node/index.js')).href);
const vite = await createServer({
  root: APP,
  configFile: join(APP, 'vite.config.ts'),
  server: { port: 5190, strictPort: false, hmr: false, watch: null },
  logLevel: 'error',
});
await vite.listen();
const base = vite.resolvedUrls.local[0];
const { chromium } = require('@playwright/test');
const proxy = process.env.HTTPS_PROXY; // for the map tiles on the ride screen
const browser = await chromium.launch({
  ...(proxy ? { proxy: { server: proxy, bypass: 'localhost' } } : {}),
  args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

async function take([name, [query, width, height, small]]) {
  const page = await browser.newPage({ viewport: { width: 400, height: 225 } });
  page.on('pageerror', (e) => console.error(name, e.message));
  const t0 = Date.now();
  // The scene is built at a small size, only the final picture is drawn large.
  await page.goto(`${base}lab/world.html?q=high&clean=1&${query}`);
  await page.waitForFunction(() => window.__ready, null, { timeout: 300_000, polling: 500 });
  const [w, h] = draft ? [960, Math.round((960 * height) / width)] : [width, height];
  const files = await page.evaluate(
    async ([w, h, small]) => {
      const world = window.__world;
      const frames = (n) =>
        new Promise((done) => {
          const step = () => (n-- > 0 ? requestAnimationFrame(step) : done());
          step();
        });
      world.setRenderScale(1);
      world.resize(w, h);
      await frames(3);
      world.renderer.render(world.scene, world.camera);
      const src = world.renderer.domElement;
      const webp = (tw, q) => {
        const c = document.createElement('canvas');
        c.width = tw;
        c.height = Math.round((tw * src.height) / src.width);
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(src, 0, 0, c.width, c.height);
        return c.toDataURL('image/webp', q).split(',')[1];
      };
      return [webp(w, 0.82), small ? webp(1000, 0.8) : null];
    },
    [w, h, small && !draft],
  );
  writeFileSync(join(out, `${name}.webp`), Buffer.from(files[0], 'base64'));
  if (files[1]) writeFileSync(join(out, `${name}-small.webp`), Buffer.from(files[1], 'base64'));
  console.log(
    name,
    `${Math.round((Date.now() - t0) / 1000)} s`,
    `${Math.round((files[0].length * 0.75) / 1024)} KB`,
  );
  await page.close();
}

async function takeRide() {
  // Taken at double size and halved: without a graphics card the ride lowers its own resolution to stay fluent.
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 });
  const t0 = Date.now();
  await page.goto(`${base}start?sim=1`);
  await page.getByTestId('onboarding-ftp').fill('250');
  await page.getByTestId('onboarding-submit').click();
  await page.goto(`${base}geraete`);
  await page.getByTestId('pair-trainer').click();
  await page.getByTestId('pair-hr').click();
  await page.goto(`${base}fahren`);
  await page.getByTestId('setup-start').click();
  await page.getByTestId('ride-screen').waitFor();
  await page.keyboard.press('Escape');
  await page.getByTestId('ride-quality').selectOption('high');
  await page.getByTestId('ride-weather').selectOption('sunny');
  await page.keyboard.press('Escape');
  // what only the simulator shows, and the frame rate of this machine, stay out of the picture
  await page.addStyleTag({
    content: '.sim-panel, .sim-banner, [data-testid="fps-badge"] { display: none !important }',
  });
  await page.waitForSelector('.world-canvas.world-ready', { timeout: 200_000 });
  await page.evaluate((d) => window.__velostubeTeleport(d), RIDE_AT_M);
  await page.waitForTimeout(draft ? 20_000 : 60_000); // everything around the new spot is built
  // A slow machine drops crank turns for a moment; wait for a normal cadence on screen.
  await page.waitForFunction(
    () => /^(8|9)\d$/.test(document.querySelector('[data-testid="ride-cadence"] .value')?.textContent ?? ''),
    null,
    { timeout: 60_000, polling: 100 },
  );
  const png = await page.screenshot({ timeout: 60_000 });
  const webp = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [1600, 900];
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, 1600, 900);
    return c.toDataURL('image/webp', 0.84).split(',')[1];
  }, png.toString('base64'));
  writeFileSync(join(out, 'ride.webp'), Buffer.from(webp, 'base64'));
  console.log('ride', `${Math.round((Date.now() - t0) / 1000)} s`);
  await page.close();
}

const queue = [...jobs];
await Promise.all(
  Array.from({ length: 2 }, async () => {
    for (let j = queue.shift(); j; j = queue.shift())
      await take(j).catch((e) => console.error(j[0], e.message));
  }),
);
if (wanted.includes('ride') || (!wanted.length && !extra.length))
  await takeRide().catch((e) => console.error('ride', e.message));
await browser.close();
await vite.close();
