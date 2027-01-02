# VeloStube

A personal, Zwift-like indoor cycling web app for computers, tablets and phones — for Mario and up to ~10 friends.
Smart trainers over Web Bluetooth (FTMS, Tacx FE-C, Wahoo and older brand protocols), virtual shifting with any
controller, the keyboard or by touch, structured workouts and a planner, Swiss GPX routes with swisstopo elevation in a
living 3D landscape with weather, FIT export, Strava upload and group rides with drafting.

`SPEC.md` is the source of truth; `docs/PROGRESS.md` has the status, decisions and open issues.

| Doc                                                | What                                                    |
| -------------------------------------------------- | ------------------------------------------------------- |
| [`docs/PROGRESS.md`](docs/PROGRESS.md)             | Phase status, decisions, open issues                    |
| [`docs/HARDWARE_TESTS.md`](docs/HARDWARE_TESTS.md) | Step-by-step checklist for the real KICKR/Tacx/Click/HR |
| [`docs/PROTOCOLS.md`](docs/PROTOCOLS.md)           | Verified byte formats and what real devices returned    |

---

## 1. Requirements

- macOS or Linux, **Node.js ≥ 22** (24 recommended) and **pnpm** (via Corepack, version pinned in `package.json`).
- To ride: **Chrome or Edge** on a computer or Android. On **iPhone and iPad**: Safari with the free
  [beacio](https://beacio.com/setup) extension (iOS 18+), or the free browser Bluefy. The Devices page shows the steps.
- For deploying: a free **Cloudflare** account. For login/upload/group rides: a **Strava API application**
  (SPEC §19: needs a Strava subscription).

```sh
corepack enable          # once per machine, provides the pinned pnpm
pnpm install
```

## 2. Run locally

```sh
pnpm dev                 # app on http://localhost:5173, API Worker on :8787 (local D1/R2/Durable Objects)
```

Open **http://localhost:5173** in Chrome (Web Bluetooth needs `localhost` or HTTPS).

- Everything works in **guest mode** without any account: devices, rides, workouts, planner, routes, FIT
  export. Data stays in the browser (IndexedDB).
- **Simulator**: open **http://localhost:5173/?sim=1** (remembered for the tab) — pairing then uses a simulated
  KICKR CORE, HR strap and Zwift Click that speak the real BLE byte protocols. `?sim=1&simTrainer=fec` (or the
  _Sim-Trainer_ switch on the Geräte page) simulates a Tacx over FE-C instead. Keys on the ride screen:
  `W`/`S` power ±10 W, `E`/`D` cadence ±5 rpm, `Q` constant power ↔ constant cadence, `X` coast,
  `[`/`]` simulated Click buttons. `?sim=0` switches back to real Bluetooth.
- Ride shortcuts: `Space` pause · `←`/`→` shift · `↑`/`↓` ERG ±5 W · `L` lap · `C` camera · `F` fullscreen ·
  `H` cowbell for the group ("Hopp hopp!", group rides only) · `Esc` menu.
- **Design system**: `design-system/velostube/MASTER.md` (rules), `tokens.css` (values, mirrored in
  `app/src/ui/theme.css`). `preview.html` shows the dark ride screen.
- **Remembered devices** (auto-reconnect without the chooser) need
  `chrome://flags/#enable-web-bluetooth-new-permissions-backend` → _Enabled_. Without it VeloStube shows a one-click
  "Neu verbinden" button.

### Pictures of the landing page and the hub

```sh
node scripts/build-site-pictures.mjs            # all pictures, about 10 minutes without a graphics card
node scripts/build-site-pictures.mjs chasseral  # one picture
```

The script takes them in the app's own 3D world and writes `app/src/ui/media/`; commit those files. Each picture is one
line in `PICTURES` in the script (route, distance, weather, camera).

### Strava in local dev (optional)

1. Create a Strava API app (see §4.2) with _Authorization Callback Domain_ = `localhost`.
2. `cp worker/.dev.vars.example worker/.dev.vars` and fill in `STRAVA_CLIENT_ID` and `STRAVA_CLIENT_SECRET`
   (generate `SESSION_SECRET` / `TOKEN_ENC_KEY` with `openssl rand -base64 32`).
3. Restart `pnpm dev`, then **Einstellungen → Mit Strava verbinden**.

### Built-in routes (GPX → real terrain)

GPX files in `GPX/` become built-in routes with the real swisstopo landscape in 3D:

```sh
node scripts/build-routes.mjs                         # all routes listed in ROUTES in the script
node scripts/build-routes.mjs zugersee                # one route
node scripts/build-routes.mjs chasseral --route-only  # corrected GPX, keep the terrain (it must still cover it)
```

The script samples swisstopo once (elevation along the track) and builds the terrain with the browser's builder
(`app/src/routes/terrain/build.ts`, loaded through Vite): detail _high_ with 10 m / 50 m grids, land cover, real
buildings, single trees and town signs. It writes `app/src/routes/builtin/` (route JSON + compressed terrain +
generated `index.ts`); commit those files. Responses are cached in `node_modules/.cache/build-routes`. To add a
route, put the GPX into `GPX/` and add an entry (slug, id, name, waypoints, optional landmarks) to `ROUTES`. The
first entry is the default route. Data © swisstopo.

- `portal: true` gives a one-way route a portal at the finish that leads back to the start.
- `track: 'osm'` credits OpenStreetMap on the map; use it for tracks made with a planner on OpenStreetMap data.
- If the GPX has no elevation, list its tunnels, galleries and bridges in `GPX/structures.json`
  (slug → `[from, to]` in metres along the track), otherwise they show up as walls or holes in the profile.
- Landmarks of a route are code: `app/src/world/landmarks/<slug>.ts` exports `LANDMARKS` (position, direction and a model
  built from the parts in `kit.ts`). `test/landmarks.test.ts` keeps them light and off the road.
- New routes also need an English name (`app/src/routes/builtin/names.ts`) if theirs is not just place names, a picture
  (`PICTURES` in `scripts/build-site-pictures.mjs`, `app/src/ui/site/pictures.ts`), and a line in
  `app/test/portal.test.ts`.

The 3D models, plants, façades and skies in `app/src/world/assets/` are built by the Blender scripts in
`tools/world-assets/`. They are committed; you only need this to change them (needs Blender's Python module `bpy`):

```bash
node scripts/build-world-assets.mjs            # everything
node scripts/build-world-assets.mjs fauna      # only one script
```

Models and façades are our own work. Ground, asphalt and bark photos and the skies are from
[Poly Haven](https://polyhaven.com) (CC0); the horizon is made from swisstopo's DHM25 / 200 m height model.

## 3. Tests

```sh
pnpm test                # unit + integration (app: Vitest/Node; worker: Vitest in workerd with real D1/R2)
pnpm e2e                 # Playwright against the simulator (starts Vite itself)
VELOSTUBE_E2E_WORKER=1 pnpm e2e e2e/multiplayer.spec.ts   # two browser contexts against `wrangler dev`
pnpm run ci              # lint + format check + typecheck + all tests + build (what GitHub Actions runs)
```

First E2E run on a new machine: `pnpm --filter @velostube/app exec playwright install chromium`.
`e2e/bench.spec.ts` measures fps at 1080p on "low" and only runs where a real GPU is available.

---

## 4. Deploy from scratch (Cloudflare Pages + Workers)

Architecture: the React app is a **Cloudflare Pages** project (`velostube`). Its Pages Function
`app/functions/api/[[path]].ts` forwards every `/api/*` request (incl. group-ride WebSockets) through a service
binding to the **Worker** `velostube-api` (Hono + Durable Objects + D1 + R2). App and API therefore share one origin
— session cookies and WebSockets work on `*.pages.dev` without CORS or a custom domain.
Everything fits in Cloudflare's free tier for ~10 riders.

### 4.1 Cloudflare login

```sh
pnpm wrangler login      # opens the browser; check with: pnpm wrangler whoami
```

### 4.2 Strava API application (skip if you only want guest mode for now)

1. Go to **https://www.strava.com/settings/api** and create an app:
   - _Application Name_: VeloStube · _Category_: Training · _Website_: `https://velostube.pages.dev` (adjust later)
   - _Authorization Callback Domain_: `velostube.pages.dev` — use the real domain the setup script prints at the end
     (Cloudflare picks e.g. `velostube-abc.pages.dev` if `velostube` is taken). Only the host, no `https://`.
2. Note the **Client ID** and **Client Secret**.

### 4.3 One command

```sh
STRAVA_CLIENT_ID=12345 STRAVA_CLIENT_SECRET=abc… pnpm cf:setup
```

(Without the env vars the script asks for them; press Enter to skip Strava.) `scripts/cloudflare-setup.mjs` is
idempotent — re-running only creates what is missing. It:

1. checks the wrangler login,
2. creates the D1 database `velostube` and writes its id into `worker/wrangler.jsonc`,
3. creates the R2 bucket `velostube-files`,
4. creates the Pages project `velostube` and writes its origin into `APP_ORIGIN` in `worker/wrangler.jsonc`,
5. applies the D1 migrations (`worker/migrations/`) remotely,
6. deploys the Worker `velostube-api` (Durable Object class `Room` included),
7. sets the Worker secrets that are missing: `SESSION_SECRET`, `TOKEN_ENC_KEY` (random, **never rotated** — it
   encrypts the stored Strava tokens), `STRAVA_VERIFY_TOKEN`, `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`,
8. builds the app and deploys it to Pages (production branch `main`),
9. registers the Strava **deauthorization webhook** (`<origin>/api/strava/webhook`, required by Strava's terms)
   the first time Strava credentials are set.

Options: `--dry-run` (show what would change), `--origin https://ride.example.ch` (custom domain; also add it
under _Pages → velostube → Custom domains_), `--strava-webhook` (re-create the webhook subscription),
`--rotate-session` (new session secret, logs everyone out).

**Commit** the updated `worker/wrangler.jsonc` (database id and `APP_ORIGIN` are not secret).

### 4.4 After the first deploy

1. Open the printed URL (e.g. `https://velostube.pages.dev`) in Chrome → **Einstellungen → Mit Strava verbinden**.
2. Make sure the Strava app's _Authorization Callback Domain_ matches the printed host.
3. **Friends**: new Strava apps allow only their owner to log in ("single player"). In the Strava API settings
   request an **athlete capacity of 10**; until Strava approves it, friends get an error at login.
4. Friends open the same URL, log in with their own Strava account and pair their own trainer. Tacx owners: see
   `docs/HARDWARE_TESTS.md` §11.

### 4.5 Custom domain, e-mail and public routes (velostube.cc)

The app runs on **https://velostube.cc** (Pages custom domain; `www.velostube.cc` too). `APP_ORIGIN` in
`worker/wrangler.jsonc` is that origin, so the Strava app's _Authorization Callback Domain_ must be `velostube.cc`.

Riders can propose imported routes for everyone (SPEC §8.5). Each proposal e-mails the admin:

- **Email Routing** is enabled on `velostube.cc`; every address there (catch-all) forwards to the admin's Gmail, which
  is a verified destination address (`pnpm wrangler email routing addresses list`).
- The Worker sends from `routen@velostube.cc` (`MAIL_FROM`) through the `EMAIL` binding. On Workers Free it can only
  send to verified destination addresses, which is all it needs.
- Secrets: `ADMIN_USER_IDS` (comma-separated, e.g. `strava:123`; these riders see **Routen freischalten** in the nav
  and are exempt from the 5-per-day limit) and `ADMIN_EMAIL` (the verified address):
  `pnpm wrangler secret put ADMIN_USER_IDS`, `pnpm wrangler secret put ADMIN_EMAIL`.

### 4.6 Updating

**Automatic:** every push to `main` runs CI (`.github/workflows/ci.yml`); when lint, typecheck, unit and E2E tests
pass, the `deploy` job applies new D1 migrations, deploys the Worker and then the Pages app. It needs two GitHub
repository secrets (_Settings → Secrets and variables → Actions_):

- `CLOUDFLARE_ACCOUNT_ID`: shown by `pnpm wrangler whoami`.
- `CLOUDFLARE_API_TOKEN`: create one at _Cloudflare dashboard → My Profile → API Tokens_ with the account
  permissions **Workers Scripts: Edit**, **D1: Edit**, **Cloudflare Pages: Edit** (plus **Workers R2 Storage: Read**
  and **Account Settings: Read**).

Worker secrets (`wrangler secret put`) are not touched by the pipeline; set them once as described above.

**Manual** (from your machine, e.g. for a fork):

```sh
pnpm run deploy                                   # Worker, then app (note: `run` — `pnpm deploy` is a pnpm built-in)
pnpm --filter @velostube/worker db:migrate:remote     # only when a new file appeared in worker/migrations/
```

### 4.7 Troubleshooting

| Symptom                                  | Check                                                                                                            |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Strava login: "redirect_uri invalid"     | Strava app _Authorization Callback Domain_ = the app's host (no scheme, no path).                                |
| Login works for you, not for friends     | Strava athlete capacity still 1 (§4.4).                                                                          |
| No e-mail for a route proposal           | Gmail address verified in Email Routing? `ADMIN_EMAIL` secret set? The response of the proposal says `notified`. |
| `/api/...` returns 500 / Worker errors   | `pnpm wrangler tail velostube-api` streams the Worker logs; `pnpm wrangler secret list` shows set secrets.       |
| Pages deploy says the service is missing | Deploy the Worker first (`pnpm --filter @velostube/worker run deploy`).                                          |
| Group ride lobby never connects          | Logged in? Group rides need a Strava login. WebSockets go through the same `/api` proxy.                         |
| No Bluetooth chooser                     | Desktop Chrome only, HTTPS or localhost; macOS: System Settings → Privacy → Bluetooth → Chrome.                  |

---

## 5. Project layout

```
app/       Vite + React + TypeScript (strict). src/{ble,devices,trainer,physics,workouts,plan,routes,world,
           ride,multiplayer,sync,ui,store,db}; functions/ = Pages Function proxy; e2e/ = Playwright
worker/    Cloudflare Worker (Hono): index.ts, room.ts (Durable Object), strava.ts, auth.ts; migrations/ (D1)
shared/    Wire types shared by app and Worker (multiplayer messages)
scripts/   cloudflare-setup.mjs
docs/      PROGRESS.md, HARDWARE_TESTS.md, PROTOCOLS.md
```

Notes: FIT files are written with manufacturer **development (255)** — VeloStube never pretends to be a Garmin
device. Garmin Connect, ANT+ USB sticks, Safari/iOS and public sign-up are deliberately out of scope.

## License

[MIT](LICENSE)
