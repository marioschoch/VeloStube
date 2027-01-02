# VeloStube — Progress

Status legend: ✅ done & tested · 🟡 done, **unverified on real hardware** · ⏳ in progress · ⬜ not started

## Task list (SPEC §16)

| Phase | Content                                                                                                 | Status |
| ----- | ------------------------------------------------------------------------------------------------------- | ------ |
| P0    | Scaffold: pnpm workspace, app + worker, lint/test/CI, i18n, routing, dark theme                         | ✅     |
| P1    | Device layer: FTMS, CPS, HR, Wahoo legacy, write queue, reconnect, simulator, BLE debug page, basic HUD | ✅ 🟡  |
| P2    | Ride session, recorder, crash recovery, metrics, summary, FIT export                                    | ✅     |
| P3    | Workouts: model, runner, editor, templates (both FTP tests), .zwo, planner                              | ✅     |
| P4    | Routes + physics + world: GPX/swisstopo, demo route, Three.js, landmarks, minimap, profile, SIM         | ✅ 🟡  |
| P5    | Virtual shifting A + B, estimator, Click (flag), button mapping, keyboard                               | ✅ 🟡  |
| P6    | Backend: Strava auth, D1/R2 sync, Strava upload + webhook, elevation proxy                              | ✅ 🟡  |
| P7    | Multiplayer: DO rooms, lobby, interpolation, avatars, drafting, rider list                              | ✅     |
| P8    | Tacx FE-C, polish, quality presets, deploy scripts, README                                              | ✅ 🟡  |

## Phase log

### P0 — Scaffold ✅

- pnpm 12 workspace: `app` (Vite 8 + React 19 + TS strict), `worker` (Hono + DO + D1 + R2), `shared` (wire types).
- `pnpm dev` runs Vite (5173, proxies `/api` incl. WebSockets) and `wrangler dev` (8787) together. Verified.
- Vitest (app: node env + fake-indexeddb; worker: `@cloudflare/vitest-plugin` in workerd), Playwright E2E
  (`app/e2e`), ESLint flat config, Prettier, GitHub Actions CI.
- German (de-CH) UI strings with an English partial fallback file; routing for all pages in SPEC §14.1; dark theme.

### P1 — Device layer ✅ (🟡 real devices unverified)

- `ble/`: structural GATT types (real Web Bluetooth and fakes both fit), UUIDs, hex helpers, **write queue**
  (one outstanding control write, per-key coalescing + rate limits, priorities, response-before-write race
  handled), **reconnect** backoff 1/2/4/8/10 s, remembered-device registry (`getDevices()` when the flag is on).
- `devices/`: FTMS trainer (feature/range read, IBD merge, request-control-first, re-request on
  "control not permitted" and on status `0xFF`, CPS crank cadence fallback after 3 s without IBD cadence),
  Wahoo legacy trainer, CPS power meter, HR strap, **FE-C** codec + trainer (done early; tests in P1),
  detection order FTMS → FE-C → Wahoo.
- `devices/sim/`: fake GATT server; **simulated KICKR** speaking real FTMS + CPS bytes with hidden mass `m_tr`
  (default 78 kg) and τ = 1 s lag; simulated rider (constant power or constant cadence, keys W/S/E/D/Q/X);
  simulated HR strap.
- `devices/hub.ts`: pairing, data merge (power/cadence trainer → power meter; HR strap → trainer), staleness,
  auto-reconnect that keeps the ride running and re-applies the last ERG/SIM command (`TrainerController`).
- UI: Geräte page (pair/unpair/reconnect, battery, manual ERG/SIM), basic HUD, simulator panel,
  **BLE debug page** (services/characteristics/props, subscribe, read, write hex, advertisement watch,
  JSON export).
- Tests: 62 unit tests (byte fixtures written by hand from the spec tables; queue/backoff with fake timers;
  FTMS ↔ simulator end-to-end incl. reconnect) + 2 Playwright tests (sim pairing + ERG; debug page).
- **Unverified on hardware**: everything touching real BLE (HARDWARE_TESTS §1–3).

### P2 — Ride session, recording, metrics, FIT ✅

- `physics/rider.ts`: SPEC §6.1 model (η = 0.98, Crr 0.004, ρ(h), v = max(v, 0.5) in P/v, coasting/stopping,
  draft via CdA_eff), sub-stepped for throttled background tabs.
- `ride/session.ts`: 20 Hz physics, 4 Hz trainer control (ERG with low-cadence protection, SIM = grade ×
  difficulty with cw = ½ρCdA_eff), 1 Hz recorder on moving time, auto-pause (0 W & 0 rpm for 3 s, toggle),
  manual pause, manual/interval/route laps, one-way finish + turn around, snapshot to IndexedDB every 10 s.
  Hooks for the workout runner (P3), virtual shifting (P5) and draft (P7).
- `ride/metrics.ts`: NP/IF/TSS, Coggan 7 zones, 5 s/1 min/5 min/20 min bests, elevation gain, kJ.
- `ride/fit.ts`: FIT via `@garmin/fitsdk` — file_id (manufacturer **development**), developer fields for VS
  debug (gear, grade sent, power required), device_info, timer events incl. pauses, 1 Hz records, laps, session
  (cycling / virtual_activity), activity. SDK Decoder round-trip in unit test **and** E2E.
- `ride/manager.ts`: start/finish/save (Dexie), crash recovery (resume / save / discard on the home page).
- UI: ride screen with huge-number HUD, Esc menu, pause overlay, shortcuts (Space, ←/→, ↑/↓, L, C, Esc);
  summary page (metrics, zones, bests, uPlot charts, **.fit herunterladen**); ride history; home page.
- Tests: +16 unit (metrics on known series, physics steady state vs numeric solve, FIT round-trip, session
  recording/auto-pause/laps/finish/recovery), +2 E2E (ride → summary → FIT decode; reload → recovery).

### P3 — Workouts & planning ✅

- `workouts/`: model (SPEC §7.1), flattening with nested repeats, per-second power profile, IF/TSS estimate,
  runner (ERG target updated every second, ramps interpolate, skip, +1 min, intensity ±1 %, ±5 W nudges,
  ERG on/off → VS with target shown, auto-laps at boundaries), templates (ramp test, 20-min FTP test,
  Endurance 60', Sweet Spot 3×12', Threshold 2×20', VO2max 5×3', Recovery 30', Openers), `.zwo`
  import/export (Warmup, Cooldown, SteadyState, IntervalsT, Ramp, FreeRide/Freeride; others warned).
- FTP tests: ramp test ends at cadence < 50 rpm for 5 s (after warm-up), FTP = 0.75 × best 1 min;
  20-min test block runs in **VS with flat trainer grade**, FTP = 0.95 × block average. Proposal shown on the
  summary page, user confirms → settings FTP.
- Planner: week/month calendar, drag workouts from the palette onto days, drag plans between days, mark
  done/skipped (rides auto-mark their plan done), home page "today's workout" with one-click start.
- UI: workout library (+ .zwo import with warnings), editor (palette, drag to reorder, %FTP or W per block,
  live zone-coloured preview with time/TSS/IF, duplicate/delete/export), interval panel on the ride screen
  and the minimal "workout view" without 3D.
- Tests: +16 unit (flatten/ramps/runner/ramp-test termination through a session, FTP proposals, `.zwo`
  round-trip under jsdom), +2 E2E (plan → start from home → 3-min workout → summary/FIT/laps → plan done;
  ramp test → FTP proposal → accept).

### P4 — Routes, world, SIM mode ✅ (🟡 SIM feel on the KICKR unverified)

- Route pipeline: GPX (trk/rte + named wpt) → LV95 (proj4, tested against official REFRAME points, < 2 m) →
  uniform ≈10 m resampling (loops periodic) → swisstopo profile (POST, ≤ 2000 points/chunk, cached by geometry
  hash in IndexedDB, Worker-proxy retry on network/CORS errors, GPX `<ele>` fallback outside CH or on failure) →
  median(5) + Gaussian(σ 30 m) → grade over ±25 m clamped ±25 % → ascent, climbs (≥ 500 m, ≥ 3 %), loop flag
  (≤ 100 m). Named waypoints within 300 m become signposts.
- Built-in synthetic **Demo-Rundkurs Emmental** (~12 km loop, rolling hills + 2 km climb), works offline.
  (Removed in P10: the real built-in routes replace it.)
- Three.js world: 500 m chunks kept within ±2 km (disposed outside), Catmull-Rom road ribbon with edge/centre
  markings, 300 m terrain strip with valley slopes + noise (vertex-coloured meadow), fog, Alps silhouette ring,
  seeded landmarks from primitives (fir forests via InstancedMesh, chalets with balcony, chapel, cows on flat
  sections, km markers, climb banners, summit signs with Swiss flag, start/finish arch, waypoint signposts),
  low-poly avatar with cadence-driven pedalling + name tag, chase/high/first-person camera (C), origin
  re-centring > 20 km, quality presets, FPS meter + auto-downgrade (< 45 fps for 5 s).
- Leaflet minimap with swisstopo WMTS + attribution; elevation profile (whole route, climbs, marker,
  next 2 km by grade); Routes page with step progress; route picker.
- **Benchmark**: headless Chromium with ANGLE/Metal on the dev Mac uses the real _Intel Iris Plus_ GPU:
  **60 fps (vsync cap) at 1920×1080 on "low"**, 0.5 ms CPU/frame, ~30 draw calls (`e2e/bench.spec.ts`; skipped
  where only SwiftShader exists, e.g. Linux CI).
- Tests: +15 unit (LV95, GPX, resampling/filters/grades/climbs, swisstopo chunking/cache/fallback/proxy with
  mocked fetch, demo loop continuity), +3 E2E (GPX import → 1-min free ride with trainer grade updates; demo
  route grade = road × difficulty + camera toggle; fps benchmark).

### P5 — Virtual shifting + Zwift Click ✅ (🟡 feel and Click unverified on hardware)

- Gears: 24 geometric 0.75 → 4.8 (configurable), start gear closest to chainring/cog; big gear number + ratio
  with shift animation; ←/→ and controller buttons; in ERG the same buttons do ±5 W.
- VS math (`physics/vs.ts`): v_virt/v_phys, F_road with θ_eff = grade × difficulty and CdA_eff, F_tr, P_req;
  force identity tested on random inputs. Trainer-reported speed used when within ±25 % of the cadence speed.
- **Strategy A**: grade solved against an RLS-estimated trainer model `a·sin γ + b + c·v²` (a = m_tr·g, start
  83 kg), clamped −10…+20 %, 4 Hz with light smoothing, shifts bypass smoothing and trigger an immediate control
  step. Estimator safeguards found with the closed-loop simulator: 4 s warm-up, learn only in the linear regime
  (grade > 0.3 %, steady vs. trainer lag, not within 1.5 s of a shift), Huber-clamped residual, bounded
  parameters, λ = 0.998; **we send cw = 0** (see D23). Converges on simulated trainers with hidden m_tr 70 and 95 kg;
  measured power within 5 % of P_req.
- **Strategy B**: ERG target = P_req(cadence), low-pass 0.6 s, immediate on shift.
- VS debug overlay (cadence, gear, g_send, P, P_req, m_tr) + FIT developer fields.
- **Zwift Click** (`devices/click/`, behind _Einstellungen → Experimentell_): plain "RideOn" handshake
  (default) or encrypted (ECDH P-256 + HKDF-SHA256 via WebCrypto, AES-CCM composed on `@noble/ciphers` AES),
  Click 0x37 / Play 0x07 / Ride-V2 0x23 frames, battery, V2-lock detection, protocol log on the Devices page.
  Simulated Click supports both handshakes. Debounce 30 ms, repeat 400/150 ms (shared with the keyboard).
- Button mapping UI ("Zuweisen" → press a button).
- Full settings page (SPEC §13).
- Tests: +29 unit (CCM vs NIST SP 800-38C examples + OpenSSL cross-check, HKDF RFC 5869, ECDH session,
  Zwift frames from BikeControl/zwiftplay, ZwiftClick ↔ simulated Click in both modes, debounce incl. fast-tap
  regression, VS identity/gears/strategies, estimator convergence, draft model), +2 E2E (keyboard shifting with
  < 0.5 s to trainer and auto-repeat; Click behind flag with encrypted handshake → shifting).
- **Unverified**: real Click handshake (no reference ciphertext exists publicly) → HARDWARE_TESTS §8 has exact
  sniffing steps; VS feel on the KICKR → §7.

### P6 — Backend ✅ (🟡 real Strava credentials not available yet)

- Worker (Hono, `createApp({ fetch })` so outbound calls are injectable): Strava OAuth login/callback with a
  signed CSRF state cookie, scope check (`activity:write,read`), user upsert, tokens **AES-GCM encrypted** with
  `TOKEN_ENC_KEY`, signed HttpOnly SameSite=Lax session cookie, `/api/me`, logout, disconnect (deauthorize).
- `/api/sync`: last-write-wins by `updatedAt` for workouts, plans, routes (meta), rides (summary) and settings;
  tombstones; returns server changes since the client's last sync.
- R2: processed routes (`routes/<id>.json`, shared with room members) and FIT files (`fit/<user>/<ride>.fit`).
- Strava upload (`POST /api/v3/uploads`, `data_type=fit`, `trainer=1`, `external_id=<rideId>`) + polling,
  automatic token refresh, activity id stored on the ride.
- Webhook: `GET` answers the challenge only with `STRAVA_VERIFY_TOKEN`; `POST` deletes tokens on
  `updates.authorized = "false"`.
- Elevation proxy `/api/elevation` → swisstopo (used only when the direct call fails).
- D1 schema `worker/migrations/0001_init.sql` (users, strava_tokens, workouts, plans, routes, rides, rooms);
  `pnpm dev` applies local migrations automatically.
- App: account store (guest / logged in / offline), "Connect with Strava" button (official colours) +
  "Powered by Strava", sync engine (on start, every 5 min, after each ride, manual), rides from other devices
  decoded from their FIT in R2, Strava card with policy **ask** (default; warns about Edge→Garmin→Strava
  duplicates), **auto** (upload after save) or **off**, "View on Strava" link.
- Tests: +12 worker integration tests in workerd with real D1/R2 and **mocked Strava** (OAuth, encrypted tokens,
  LWW, upload + polling, token refresh, webhook challenge + deauth, R2, proxy); +6 app tests (sync engine, remote
  FIT decoding, upload polling).
- **Needs Mario**: Strava API app credentials — see README "Strava" (P8) and HARDWARE_TESTS §9.

### P7 — Multiplayer ✅

- Room Durable Object (WebSocket Hibernation API; rider state also in socket attachments so it survives
  hibernation), max 10 riders, host-only start, 10 s countdown via alarm (everyone starts at d = 0), 10 Hz
  broadcasts while riding, ping/pong, stale-sequence rejection, rejoin resumes the position.
  Routes `POST /api/rooms`, `GET /api/rooms/:code`, `GET /api/rooms/:code/ws`.
- Dev-only login `POST /api/auth/dev-login` — active only with `DEV_LOGIN=1` **and** a localhost host
  (local multiplayer testing / E2E; impossible on a deployed Worker).
- Client: clock sync (lowest-RTT ping), dead reckoning `d + v·(now − tSample)`, **closed-form critically damped
  follower with velocity feed-forward** (no steady-state lag; a plain spring trailed by 2v/ω ≈ 6.7 m at 36 km/h,
  almost the whole draft window — found by the unit test), snap > 20 m, fade 15 s after disconnect, same-lap
  drafting from interpolated positions, lane offsets, distinct colours, rider list with ± seconds,
  "Windschatten NN %" badge, remote avatars in the world and on the minimap.
- Group page: create room (route uploaded to R2; built-in routes ship with the app), join by code
  or `/join/<code>`, lobby with ready toggles, trainer status, invite link, countdown → ride.
- Tests: +4 worker tests (lobby/start/countdown/broadcast/ping/rejoin/room full/auth), +7 unit tests
  (interpolation, clock sync, lanes), **two-context Playwright E2E against `wrangler dev`**
  (`VELOSTUBE_E2E_WORKER=1 pnpm e2e e2e/multiplayer.spec.ts`): both riders visible, draft > 0 for the rider behind.

### P8 — Tacx FE-C, polish, deploy, README ✅ (🟡 real Tacx and a real Cloudflare deploy unverified)

- **FE-C**: simulated Tacx (`SimTrainerDevice` with `protocol: 'fec'`, `?sim=1&simTrainer=fec` or the _Sim-Trainer_
  switch on Geräte) speaking real ANT frames on `fec2`/`fec3`: pages 49/50/51/55 in, 16/25 broadcast, optional page 71
  replies; model mass = rider + bike from page 55 (like Tacx). The hub now sends rider/bike weight and wheel size from
  Einstellungen to FE-C (page 55) and Wahoo legacy trainers on connect and on change (was never called before).
  `FecTrainer` drops frames with a bad checksum (a corrupted power byte was reported as data before).
  Exact test frames for a real Tacx in HARDWARE_TESTS §11, pinned by unit tests.
- **Deploy**: `pnpm cf:setup` (`scripts/cloudflare-setup.mjs`, idempotent, `--dry-run`) creates D1/R2/Pages, writes
  `database_id` + `APP_ORIGIN` into `worker/wrangler.jsonc`, applies migrations, deploys the Worker, sets missing
  secrets (generated; `TOKEN_ENC_KEY` never rotated), builds + deploys Pages, registers the Strava deauth webhook.
  Pages Function `app/functions/api/[[path]].ts` proxies `/api/*` to the Worker via a service binding (D27).
  `pnpm run deploy` for updates. Root script `pnpm wrangler …`.
  **Verified locally** with `wrangler pages dev` + `wrangler dev`: `/api/health`, SPA fallback (`/fahren` → index),
  dev-login cookie through the proxy, and a group-ride WebSocket (`welcome` received) — all through the Pages Function.
  `--dry-run` ran against Mario's real account (read-only: logged in, no VeloStube resources exist yet).
- **Polish**: React error boundary per page (+ ride screen) with reload; Screen Wake Lock during rides; `F`
  fullscreen; Esc menu gets trainer difficulty, graphics quality and fullscreen; "Fahrt verwerfen" needs a second
  click (was one click to lose a ride); notice when the FPS meter lowers the preset; quality shown in German;
  "Erste Schritte" checklist on Start until the first ride; trainer kind labels (FE-C, Wahoo (Legacy));
  route-level code splitting (start bundle 515 → ~170 kB gzip; three.js/Leaflet/FIT SDK load with their pages) with
  a one-time reload when a redeploy removed old chunks.
- **README**: requirements, local dev, simulator keys, tests, deploy from scratch (Strava app, one command, what it
  does, friends/capacity, updating, troubleshooting), layout.
- Tests: +13 unit (FE-C pages 16/25/50/71 edge cases, checksum handling, HARDWARE_TESTS frames, FecTrainer ↔ simulated
  Tacx: ERG, SIM with cw only on change, no-page-71 trainers, hub reconnect + settings → page 55), +3 E2E (Tacx FE-C on
  Geräte; first-steps card; ride menu difficulty/quality/two-step discard). Totals: 164 app + 16 worker unit/integration
  tests, 15 E2E + the multiplayer E2E (`VELOSTUBE_E2E_WORKER=1`), all green.

### P9 — Fixed bike, one-time FTP, Chasseral with real terrain, redesign ✅

- **Fixed standard bike** (`physics/bike.ts`): 7.2 kg, CdA 0.36 m² (road position on the hoods; published hoods range
  ≈ 0.32–0.40 m², drops ≈ 0.30–0.35 m²), 700×25C wheel 2.105 m, 50/14 physical gear, 24 virtual gears 0.75–4.8,
  draft model unchanged. Removed from Settings (type, page, sync): older stored/synced values are dropped on load.
- **FTP once**: first start asks for FTP (+ weight) before any screen; logged-in riders on a new device wait for the
  first sync. Afterwards read-only; a **completed** FTP test (ramp test ended by the cadence criterion, or ≥ 19 min
  of the 20-min block) sets it automatically; an aborted test says so and leaves the FTP alone (`store/ftp.ts`).
- **Built-in route _Chasseral ab Nods_** from `GPX/` via `scripts/build-routes.mjs` (no new dependencies: own PNG
  decoder, node:zlib): swisstopo profile every ≤ 10 m, 20 m DEM grid (route + 1.6 km), 100 m DEM grid (± 12 km),
  VECTOR25 land cover (10 m / 100 m), Chasseral transmitter as landmark → `app/src/routes/builtin/` (route JSON
  88 kB, terrain 302 kB deflate). Request cache in `node_modules/.cache/build-routes`.
- **Real terrain world** (`world/terrain/`): 400 m tiles at 10 m vertices within 0.8/1.2/1.6 km (low/medium/high)
  with the road corridor carved in (flat to 17 m, blended over 22 m), land-cover colours, instanced firs on mapped
  forest + lone firs on pastures; 4 km far blocks at 50/100/200 m with holes under loaded tiles and skirts; forest
  canopy raised in the far view; exponential haze; Alps ring at 30 km biased to the south-east; distance-based depth
  bias on the road. Measured on the dev Mac (ANGLE/Metal): 60 fps at 1440×900 on low (~190k triangles) and high
  (~400k triangles with shadows).
- **Redesign** (design skill, app style "true-black flat"): warm near-black ground, Inter, lightness steps instead of
  borders, ruled T-frame shell with icon nav, live device status and rider in the top bar, white-pill primary,
  home with week KPIs / today / last rides / featured route profile, two-column settings, onboarding screen with the
  app icon; icons (favicon, apple-touch, manifest) from `velo-stube-icon.jpg`.
- Tests: +9 unit (built-in route, terrain decode/lake/forest, road corridor, retired settings, FTP once/test-only,
  aborted tests), E2E: global onboarding state (Playwright `storageState` incl. IndexedDB), onboarding test, ramp
  test applies FTP automatically, Chasseral ride with real terrain.

### P9.1 — Nods – Chasseral – Nods (out-and-back) ✅

- The built-in route is now the intended GPX `GPX/nods-chasseral-nods.gpx`: Nods → Chasseral → Nods, 21.4 km,
  ≈ 720 m, U-turn at the summit. The terrain file is unchanged (`build-routes.mjs --route-only` checks it still
  covers the track by the full 1.6 km margin); route id `builtin-chasseral` kept.
- **Out-and-back ≠ loop**: a route is a loop only if it also arrives heading the way it left (D43); otherwise it is
  ridden once and finishes at the start. Lists say _Hin und zurück_.
- **Repeated road built once** (`world/retrace.ts`, D44): every 10 m point is mapped to the first point on the same
  road; chunks build road/terrain/props only for new road, riding the way back loads the chunks of the way up, signs
  are owned by the chunk that builds their road. Previously the summit area had two overlapping road ribbons.
- **U-turn**: the spline is split at the turning point (no hook), the road ends in a rounded turning circle, riders
  follow a half ellipse from their lane to the other lane, the chase camera turns by angle around the rider, and the
  look-ahead does not jump onto the way back. Waypoints on a road ridden twice belong to the first pass.
- Tests: +7 unit (loop vs out-and-back, U-turn and repeated road on synthetic routes, hairpin legs stay apart,
  lollipop, U-turn pose, the built-in route), E2E: Chasseral ride through the summit U-turn and down on the road of
  the way up.

### P10 — Zugersee with detailed terrain, demo loop removed, VS grade feel ✅

- **Demo loop removed** (`routes/demo.ts`): the first built-in route is the default (`DEFAULT_ROUTE_ID`); unknown or
  retired ids (old `demo-emmental` recoveries) ride the default route.
- **Built-in route _Rund um den Zugersee_** (`GPX/Zugersee.gpx`, 36.3 km loop from Zug, clockwise via Walchwil,
  Arth, Immensee, Risch, Cham; the default route). Bridges/underpasses: 61 track points where the swisstopo profile
  disagreed locally with the GPX elevation (up to +14 m under an embankment) take the GPX elevation (D46).
- **Detail profile** `detail: 'high'` in `build-routes.mjs`, opt-in per route (D45): DEM 10 m (masked to 2.3 km from
  the track, the rest from the far grid) / far DEM 50 m, land cover 5 m / 50 m (WMS in ≤ 2000 px pieces), plus
  14 283 buildings (swissTLM3D footprints + heights) and 27 055 single trees from the swisstopo base-map vector
  tiles (z14, own MVT decoder `scripts/lib/mvt.mjs`), kept ≥ 4.5 m / 5 m off the track. Terrain file 2.2 MB
  (Chasseral 0.3 MB, unchanged).
- **World**: near tiles at half the DEM spacing (5 m here, 10 m for Chasseral), forest trees still on a 10 m
  lattice, one more 50 m far ring; per tile one merged building mesh (walls with a window band per floor, gable roof
  with eaves on rectangular houses ≤ 18 m wide, flat roofs otherwise, church roofs steeper) and instanced broadleaf
  trees; generated chalets/chapels and lone firs are off where the map has the real ones; Phong terrain material
  with specular only on water (vertex attribute) for sun glints on the lake. Benchmark (Intel Iris Plus, ANGLE
  Metal, 1080p, low): 58.7 fps avg, 52 min, ~570k triangles.
- **VS grade feel** (D47): momentum filter on the road grade (τ = m / (P/v² + ρ·CdA·v), 1.5–15 s) and descents at
  half. Small dips/rises no longer swing the pedal force at once; sustained grades are felt in full after a few τ.
  The VS debug overlay shows road → felt grade.
- **Estimator fix** (D48): with grades that keep changing, the RLS traded the grade term for the aero term and
  drifted (closed loop: m_tr 70 kg → 40 kg, offset at its clamp). It now fits through the trainer's response lag in
  the power domain; the closed loop converges to 70.2 kg / 2.75 N with momentum ramps.
- Tests: +10 unit (Zugersee route and detailed terrain, buildings geometry/decoding, grade feel), estimator closed
  loop judged against the lag-filtered P_req; E2E default route is the Zugersee with buildings loaded. Without a
  GPU (SwiftShader, CI) the Zugersee renders slowly enough that the ride clock falls behind the wall clock (real
  GPU: one 0.7 s load stall at the start, then real time), so the wall-clock E2E tests ride the Chasseral or the 2D
  workout view; the home-page workout test got more time. The shifting E2E now taps like a human (key held 50 ms):
  Playwright's 0 ms taps fell inside the 30 ms button debounce and merged, which the 3D load had hidden before.

### P11 — Real terrain for imported routes, public routes with approval, velostube.cc ✅

- **Trim on import** (`routes/trim.ts`, D51): name + cut start/end (map: kept red, cut grey) before the pipeline;
  cut parts and waypoints nearer to them are never stored.
- **Terrain built in the browser** (`routes/terrain/`, D49): Web Worker port of `build-routes.mjs` (_standard_
  detail, own PNG decoder on DecompressionStream, CompressionStream for the file). For routes of any shape: the near
  DEM is masked to 2.3 km from the track (chamfer distance field on 100 m), near land cover skipped where no WMS piece
  is within 2.5 km, spacings grow for large routes (near 20/25/40/50 m, far 100/200/400 m; > 8 M near cells → no
  terrain). Live check on the Chasseral track: 105 requests, 6.8 s, 277 KB, near heights identical to the script's
  file (max Δ 0.00 m), land cover 100 % equal. Starts right after the import; stored in IndexedDB `terrains`.
- **Public routes** (D50): proposal = route JSON + terrain upload (`POST /api/route-submissions`, multipart, stored
  as is in R2, D1 `route_submissions`, migration 0002), 5 per rider per 24 h, one open proposal per route; e-mail to
  the admin via the Email Routing `send_email` binding; `/admin/routen` (map, profile, terrain check, rename,
  approve / reject with reason / withdraw); `GET /api/public-routes` lists approved ones for everyone (cached in
  IndexedDB `publicRoutes`, terrain fetched once), also in group rides. The list carries `sourceRouteId`: the
  proposer's own copy is hidden behind the public route and `deleteRoute` refuses it while approved.
- **velostube.cc**: Pages custom domain (+ www), `APP_ORIGIN = https://velostube.cc`, Email Routing on with a
  catch-all to Gmail, sender `routen@velostube.cc`.
- Tests: +7 app unit (PNG, distance field, planning, build → parseTerrain round trip with mocked swisstopo, retries,
  trimming), +5 worker (validation, login, propose → e-mail → admin approve → public → withdraw, 5/day limit, sizes);
  E2E: import dialog in the GPX test, new `public-routes.spec.ts` (needs `VELOSTUBE_E2E_WORKER=1`, live swisstopo).

### P12 — Detail _high_ for all routes, town signs ✅

- **One terrain builder** (D52): `app/src/routes/terrain/build.ts` builds every terrain; `scripts/build-routes.mjs`
  loads it through Vite (`ssrLoadModule`) and only does the route itself (track, elevations, repairs, waypoints,
  landmarks). The script's own grid, cover and vector-tile code and `scripts/lib/{png,mvt}.mjs` are gone.
- **Detail _high_ by default** (D53): 10 m / 50 m grids, land cover 5 m, buildings and single trees
  (`features.ts`, `mvt.ts`), with the finest spacings that fit (limits: far ≤ 1 M cells, near fetch ≤ 2.4 M points).
  Chasseral rebuilt: 10 m terrain, 608 buildings, 4365 trees, 0.9 MB (was 0.3 MB). Zugersee rebuilt with the shared
  code: same grids, 13 977 buildings (−2 % at the 1.3 km edge). The Chasseral route JSON was kept (a rebuild changed
  242 elevations by up to 5 m in the bridge repair; unrelated to the terrain).
- **Town signs** (D54): derived from the base map's residential land use and place names (`townSigns()`), stored in
  the terrain header (`towns`, `trackLengthM`), snapped to the course in `signEvents`, drawn by `townSign()` (blue,
  end sign with red bar). Chasseral: leave Nods 0.58 km, enter Nods 20.87 km; Zugersee: 26 signs (Zug, Oberwil,
  Walchwil, Arth, Immensee, Risch, Buonas, Hünenberg See, Cham and a few hamlets).
- Imported routes with an older (_standard_) terrain: "Mit Häusern und Ortstafeln neu erstellen" on the routes page
  (`TerrainRow.detail`). New progress phase "Häuser, Bäume, Ortstafeln". Admin review shows buildings and signs.
- Approved routes: importing a GPX that is already public shows a notice and selects the public route; public list
  cached 60 s (was 300 s). Upload limit for proposal terrains 32 MB (was 12 MB).
- Tests: +7 app unit (town-sign rules, MVT round trip, sign snapping, high build with mocked vector tiles, built-in
  town signs); E2E `public-routes.spec.ts` checks houses in the admin review, the replaced own copy without delete,
  and withdraws leftover test routes so it can run again.

### P13 — New 3D world, weather, riding physics ✅ 🟡

- One renderer for all routes, swisstopo or generated; own Blender models (cyclist, animals, vehicles, props, trees,
  plants, façades), CC0 textures and skies, real horizon.
- 7 kinds of weather plus automatic; wind, wet roads, snow; setting in the ride menu and in the settings.
- Automatic braking for bends, wind, wheel inertia; riding animation driven by power, cadence, speed and grade.
- Streaming in time slices, everything freed behind the rider, adaptive resolution, emergency gear.
- 🟡 Frame rates measured with a software renderer only.

### P14 — Landing page, light redesign, new logo ✅

- **Landing page** for new visitors (`/`, always at `/willkommen`): the world as hero picture, route signpost, weather
  switch, own GPX, training, group rides, what you need. `/start` asks for the FTP; riders who already have an account
  can log in there. The visitor's language is kept in `guestLanguage.ts`, not in the settings: writing the settings would
  overwrite a returning rider's synced profile.
- **Hub** rebuilt around the route you ride next; week as bars, latest rides, route pictures. Top bar instead of the
  sidebar. Ride setup shows the chosen route.
- **Design system "Wegweiser"**: light, one accent, Commissioner; the ride screen keeps its dark look.
- **New logo** (gable = bike frame, chimney = seat post) in the header and all icons.
- **Pictures** from the 3D world with `scripts/build-site-pictures.mjs`.
- **No plants on pavements** (`place.paved`), covered by a unit test.
- E2E: `site.spec.ts`.

### P15 — Any trainer, any device ✅ (🟡 only tested with simulated devices)

- **Connecting**: one GATT operation at a time per device, retries, fallback from one protocol to the next, chooser
  without filters, error messages that say what to do.
- **Trainers**: FTMS with slope, power or resistance level; FE-C with level and capabilities; Wahoo; Elite, Kinetic,
  CycleOps, Bkool and Echelon from protocol descriptions; anything that sends power or speed as read-only.
- **Conversion** between power, slope and level, so workouts, hills and virtual gears work on all of them.
- **Sensors**: cadence, speed, choice of the power source, estimated power for trainers without electronics.
- **Controllers**: Zwift Click/Click V2/Play/Ride, Elite Square, Cycplus BC2, ThinkRider VS200, OpenBikeControl, KICKR
  BIKE, gamepads, buttons on the screen. The Click switch in the settings is gone.
- **iPhone, iPad, Android**: instructions per platform, ride screen for phones and tablets, everything by touch.
- Simulator: trainers that know only power, only slope, only levels, or nothing (`?simTrainer=ftms-level` etc.).
- Tests: `trainers`, `controllers`, `hub`; E2E `touch.spec.ts` on phone and tablet sizes.

### P16 — Ten more built-in routes, portal, landmarks ✅

- Ten well-known Swiss road rides (23–34 km): flat (Lac de Joux), rolling (Lavaux, Lugano – Morcote, Zürich 2024
  circuit), ≈ 600 m (Albis – Buchenegg, Appenzell, Brünig, Oberalp) and > 1000 m (Weissenstein – Balmberg, Grosse
  Scheidegg). Tracks checked for ferries, borders, short detours, unpaved shortcuts and false ramps.
- One-way routes of these end in a **portal** back to the start (`meta.portal`, `lapLength()`); session, 3D view, group
  distances, FIT and summary treat it as the next lap, and the jump is not climbing.
- `GPX/structures.json`: tunnels, galleries and bridges from OpenStreetMap, levelled when the route is built.
- Hand-made landmarks for each of the ten (`app/src/world/landmarks/`).
- Fixed on the way: the far terrain drew its 4 km block borders as a green wall across the road where ground tiles lay
  on them.

## Decisions

| #   | Decision                                                                                                                                                                                                       | Why                                                                                                                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | TypeScript **6.0** (not 7.0)                                                                                                                                                                                   | typescript-eslint supports `<6.1`; TS 7 (native) has no JS API yet.                                                                                                     |
| D2  | Vitest **4.1** everywhere                                                                                                                                                                                      | `@cloudflare/vitest-plugin` (renamed from vitest-pool-workers) needs ^4.1.                                                                                              |
| D3  | Worker `compatibility_date` 2026-10-01                                                                                                                                                                         | Must be ≤ the bundled workerd's max date; bump with wrangler.                                                                                                           |
| D4  | Extra workspace package `shared/`                                                                                                                                                                              | Multiplayer message types used by both app and Durable Object; avoids drift.                                                                                            |
| D5  | Extra app folders `store/` (Zustand) and `db/` (Dexie)                                                                                                                                                         | Not in SPEC §3 layout but needed; everything else follows §3.                                                                                                           |
| D6  | English is a partial dictionary falling back to German                                                                                                                                                         | SPEC asks for "a simple i18n file so English can be added".                                                                                                             |
| D7  | Routes use German paths (`/geraete`, `/fahren`, …)                                                                                                                                                             | Matches the German UI; `/debug/ble` and `/join/<code>` as in the SPEC.                                                                                                  |
| D8  | Simulator = fake GATT devices speaking real bytes                                                                                                                                                              | Exercises the real FTMS/CPS/HR code paths; the debug page works on them.                                                                                                |
| D9  | FE-C implemented in P1 (not P8)                                                                                                                                                                                | Needed by the detection order; formats were already verified.                                                                                                           |
| D10 | FE-C reserved bytes sent as `0xFF`                                                                                                                                                                             | ANT+ FE-C profile; Auuki uses `0x00`. 🔬 confirm on a Tacx.                                                                                                             |
| D11 | FTMS sends Request Control, then Start/Resume once                                                                                                                                                             | Harmless on KICKR; some Tacx need Start before targets.                                                                                                                 |
| D12 | VS debug values stored as FIT developer fields                                                                                                                                                                 | "Log … to the ride file" (SPEC §6.3); readable in GoldenCheetah etc.                                                                                                    |
| D13 | Pauses = sample gaps > 2.5 s → FIT timer stop/start events                                                                                                                                                     | Recorder only samples moving time.                                                                                                                                      |
| D14 | Shift buttons in ERG adjust ±5 W (also ↑/↓)                                                                                                                                                                    | SPEC §5.1 / §6.4.                                                                                                                                                       |
| D15 | 20-min FTP test: trainer feel flat, world keeps route grade                                                                                                                                                    | "flat grade, rider shifts"; the avatar still follows the route.                                                                                                         |
| D16 | .zwo `Power` ≥ 5 imported as absolute watts                                                                                                                                                                    | Zwift files with `ftpOverride` use watts; fractions are < 5.                                                                                                            |
| D17 | Ramp test template has 45 steps (to 980 W)                                                                                                                                                                     | Open-ended in practice; ends on cadence or manual stop.                                                                                                                 |
| D18 | Free segments count as 60 % FTP in TSS estimates                                                                                                                                                               | Needs some assumption; only affects the estimate.                                                                                                                       |
| D19 | Uniform resampling (length / round(length/10 m))                                                                                                                                                               | Exact filter windows; loops become periodic without a seam.                                                                                                             |
| D20 | swisstopo called directly (CORS `*`), Worker proxy only as fallback                                                                                                                                            | Verified CORS; saves Worker requests.                                                                                                                                   |
| D21 | Lakes not rendered                                                                                                                                                                                             | SPEC marks them optional; terrain strip slopes would hide them.                                                                                                         |
| D22 | World draw distance via fog/far plane; ±2 km always loaded                                                                                                                                                     | SPEC §9.1; presets differ in fog/density/resolution/shadows.                                                                                                            |
| D23 | VS strategy A sends **cw = 0** (crr 0.004)                                                                                                                                                                     | With 50×14 the flywheel is fast; a trainer aero term dominated small forces, forced negative grades, and made the estimator ill-conditioned (found in closed-loop sim). |
| D24 | Click: plain "RideOn" handshake by default, encrypted as an option                                                                                                                                             | BikeControl (most current) uses plain; zwiftplay/virtual-cog document the encrypted path.                                                                               |
| D25 | AES-CCM built on `@noble/ciphers` AES block + own CCM                                                                                                                                                          | No audited CCM in noble; WebCrypto lacks CCM. Verified vs NIST + OpenSSL.                                                                                               |
| D26 | Debounce settles on the latest raw state                                                                                                                                                                       | A press+release inside 30 ms would otherwise leave a button "held" (found while writing E2E).                                                                           |
| D27 | Frontend and API on one origin (Vite proxy in dev, Pages Function proxy in prod)                                                                                                                               | SameSite cookies + no CORS; works on *.pages.dev without a custom domain.                                                                                               |
| D28 | Ride samples are not synced as rows; the FIT in R2 is the source                                                                                                                                               | Keeps D1 small; summary pages decode the FIT on other devices.                                                                                                          |
| D29 | Manual Strava upload button available in every policy                                                                                                                                                          | "off" only disables prompts/auto-upload.                                                                                                                                |
| D30 | Dev-login guarded by `DEV_LOGIN=1` + localhost host                                                                                                                                                            | Two-context E2E and local group tests without Strava; cannot run in production.                                                                                         |
| D31 | Remote-rider smoothing in closed form with velocity feed-forward                                                                                                                                               | Exact for any frame time, no lag at constant speed (drafting needs metre accuracy).                                                                                     |
| D32 | Simulated Tacx = same hidden physics as the sim KICKR, FE-C framing; model mass from page 55                                                                                                                   | Exercises the real FecTrainer code path; Tacx uses user weight in its track-resistance model.                                                                           |
| D33 | Deploy = one idempotent Node script (`pnpm cf:setup`)                                                                                                                                                          | Mario deploys from scratch with one command; re-runs are safe; no extra tooling.                                                                                        |
| D34 | `APP_ORIGIN` in `wrangler.jsonc` = production origin; dev scripts pass `--var APP_ORIGIN:http://localhost:5173`                                                                                                | One config file, no wrangler environments (DO/D1 bindings are not inherited by envs).                                                                                   |
| D35 | Scripts are called with `pnpm run deploy` / `pnpm run ci`                                                                                                                                                      | `pnpm deploy` and `pnpm ci` are pnpm built-ins and silently do something else.                                                                                          |
| D36 | Worker secrets generated by the script; `TOKEN_ENC_KEY` never rotated, verify token rotated on webhook (re)creation                                                                                            | Rotating the encryption key would make stored Strava tokens unreadable.                                                                                                 |
| D37 | Pages lazy-loaded per route + one-time reload on missing chunks                                                                                                                                                | Start bundle 515 → ~170 kB gzip; Pages serves only the current deployment's assets.                                                                                     |
| D38 | FE-C frames with a bad checksum are dropped                                                                                                                                                                    | BLE corrupts rarely, but a wrong power byte would go straight into the ride file.                                                                                       |
| D39 | Bike, CdA, gears, wheel and draft are constants, not settings                                                                                                                                                  | Mario's call: identical equipment for everyone keeps times and group rides fair; fewer knobs.                                                                           |
| D40 | FTP: entered once, then only completed FTP tests change it (applied without confirmation)                                                                                                                      | Mario's call. Completion rules keep an aborted test from wiping a good FTP.                                                                                             |
| D41 | Real terrain baked at build time from swisstopo (profile service + WMS), not fetched at ride time                                                                                                              | Works offline, deterministic, ~400 profile requests once instead of on every ride; no GeoTIFF dependency.                                                               |
| D42 | Terrain = carved 10 m tiles near the rider + holed far blocks, not per-route strips                                                                                                                            | Strips overlap on switchbacks; one heightfield with the road corridor carved in keeps every road leg on the ground.                                                     |
| D43 | Loop = same start/finish **and** same direction; out-and-back is one-way                                                                                                                                       | Riding an out-and-back "again" would start with a U-turn at the finish; laps make no sense there.                                                                       |
| D44 | Repeated road is mapped to its first pass and built once (not de-duplicated by position at render time)                                                                                                        | Chunks follow course distance, so the way back would rebuild the same road: two ribbons z-fight and props double. The mapping keeps chunking as it is.                  |
| D45 | Finer terrain, buildings and trees are a per-route opt-in (`detail: 'high'`), not the new default                                                                                                              | Mario's call ("nicht als Standard"): Zugersee only; standard routes keep their small terrain files and unchanged rendering.                                             |
| D46 | Bridges/underpasses repaired from the GPX's own elevation where it disagrees locally (> 2.5 m)                                                                                                                 | The terrain model has no structures; the GPX (Strava) elevation knows them. Only short local deviations switch, so swisstopo stays the reference everywhere else.       |
| D47 | VS feels the grade through the bike's momentum and descents at half                                                                                                                                            | Mario: small grade changes swung VS far too much. Speed is tied to cadence in VS, so momentum had to be modelled; Zwift also halves descents.                           |
| D48 | Estimator fitted through the trainer lag in the power domain                                                                                                                                                   | Found with the momentum ramps in the closed-loop sim: the old grade-domain regression drifted whenever grade and cadence changed together, which real roads do.         |
| D49 | Terrain for imported routes is built in the rider's browser, not in a Worker/Workflow                                                                                                                          | Workers Free allows 10 ms CPU per invocation/step and 50 external subrequests; PNG decoding and packing alone exceed that. swisstopo allows CORS; the browser has time. |
| D50 | Public routes need the admin's approval; the Worker stores the rider's files unchanged                                                                                                                         | Mario's call. Parsing/validating a 1 MB route in the Worker would not fit 10 ms CPU; the admin checks map, profile and terrain on /admin/routen instead.                |
| D51 | Trimming happens before the import and drops the cut parts for good                                                                                                                                            | Privacy: tracks often start at home. Cutting only at proposal time would still sync the full track to R2.                                                               |
| D52 | The build script runs the browser's terrain builder instead of its own copy                                                                                                                                    | One implementation: built-in and imported routes get the same detail and town signs; the copy had already drifted (distance field, limits).                             |
| D53 | Detail _high_ for every route, adaptive where a route is too large                                                                                                                                             | Houses and single trees make places recognisable; the near mask and spacing ladder keep requests, memory and file size bounded (≈ 2 MB for 36 km with towns).           |
| D54 | Town signs derived from land use + place names, not surveyed positions                                                                                                                                         | No open dataset has the real sign positions; the edge of the built-up area is where they usually stand. Names are the official locality names of the base map.          |
| D55 | The 3D world is one renderer over `TerrainData`; routes without survey data get a generated `TerrainData`                                                                                                      | The old strip world for imports looked much worse than the detailed one. One code path means every uploaded GPX gets the full landscape automatically.                  |
| D56 | Own Blender models + CC0 photo textures instead of three.js primitives only (changes SPEC §9.3)                                                                                                                | Mario asked for a world that is a pleasure to look at. Everything is scripted and reproducible; nothing is licensed from third parties except CC0.                      |
| D57 | Automatic braking for bends, wind and wheel inertia change game speed only; trainer control is untouched                                                                                                       | The ride should feel physical, but resistance at the pedals was tuned on hardware (D47, D48). Off in groups (wind) so that everybody is equal.                          |
| D58 | Render resolution adapts before the quality preset; emergency gear below “low”                                                                                                                                 | Weak laptops keep the full world and a smooth picture; resolution is what costs integrated graphics most.                                                               |
| D59 | Everything is freed 90 m behind the rider                                                                                                                                                                      | Memory and graphics load stay constant on long rides.                                                                                                                   |
| D60 | Light pages, dark ride screen                                                                                                                                                                                  | The pages are read by day and sell the world with pictures; the ride screen is read from 2–3 m next to a bright scene.                                                  |
| D61 | English is complete and typed as a full dictionary (replaces D6): a missing text fails the build. Built-in workouts are translated when they are read (`workouts/localize.ts`); texts outside React use `tr()` | The site offers an English switch on its landing page, so no page may fall back to German. Own workouts and routes keep the words their rider typed.                    |
| D62 | Default mode SIM; VS only selectable with a connected Click (setting renamed to `freeRideMode`, a stored 'vs' is reset)                                                                                        | Mario's call. The old default 'vs' was saved for everyone, so it can't be told from a choice.                                                                           |
| D63 | Ride pictures use Strava's partner photo slots when offered; otherwise the rider adds them (saved + edit page opened)                                                                                          | Strava's public API has no photo upload (checked 2026-12). Zwift's way is a partner feature that Strava enables per app; the code works without a change once it does.  |
| D64 | Virtual gears for everyone, with any controller, keyboard or touch (replaces D62; SIM stays the default mode)                                                                                                  | Mario's call.                                                                                                                                                           |
| D65 | No ANT+. iPhone/iPad through beacio or Bluefy instead of a native app                                                                                                                                          | Mario's call on ANT+. Apple's browsers have no Web Bluetooth; both tools give it to the unchanged web app.                                                              |
| D66 | Brand protocols without hardware at hand are included and marked as not yet checked                                                                                                                            | Mario wants as many trainers as possible; a wrong brake command can be seen and switched off.                                                                           |
| D67 | One-way routes end in a portal to the start instead of a finish; only built-in routes that say so                                                                                                              | Mario's idea: famous passes stay one-way without boring loops back. Imported routes keep their finish.                                                                  |
| D68 | Portal laps keep real positions in the FIT file                                                                                                                                                                | Strava then shows a straight line from finish to start; inventing a way back would be wrong.                                                                            |
| D69 | Landmarks are code (painted parts), loaded per route                                                                                                                                                           | Small, no licences, and one file per route; the terrain files stay pure map data.                                                                                       |

## Open issues

- Deployed with `pnpm run deploy`: Pages `velostube` (velostube.cc, velostube.pages.dev) and Worker `velostube-api`
  (`/api/health` checked after each deploy).
- Strava webhook registration in `cf:setup` is untested (needs real credentials) → HARDWARE_TESTS §12 step 6.
- FE-C: page 71 status-code meanings come from one source (🟡); reserved bytes `0xFF` vs `0x00` (D10) 🔬 →
  HARDWARE_TESTS §11.
- Everything touching real BLE devices is unverified (KICKR, Tacx, Click, HR) → HARDWARE_TESTS §1–8, §11. The same for
  the brand protocols and controllers of P15 (§14) and for iPhone/iPad (§13).
- Echelon bikes with newer firmware only talk to Echelon's own app; Click V2's left half may need an unlock by Zwift.
- The new 3D world was checked with a software renderer only: frame rates on real graphics chips are unmeasured (run
  `pnpm e2e bench` on the target computer).
- Chasseral transmitter position is the swisstopo summit point moved off the road (OSM was unreachable at build
  time); move it in `scripts/build-routes.mjs` if it looks off.
- Imported routes get _standard_ terrain (no buildings/single trees); the near grid spans the route's bounding box,
  so very long diagonal routes get coarser grids (up to 50 m) or none. Terrain is not synced between devices
  (rebuilt on demand).
- The Node build script and `app/src/routes/terrain/build.ts` duplicate the standard-detail logic (same format,
  guarded by parseTerrain and the live check in P11).
- VS grade feel (momentum, half descents) is tuned in the simulator; check it on the KICKR (HARDWARE_TESTS §7).

## Needs Mario

- **Strava photos**: ask developers@strava.com to enable photo upload (`photo_metadata`) for the app's client id. Until
  then riders add the pictures by hand.
- **Deploy**: `wrangler` is already logged in on the dev Mac. Create the Strava API app (README §4.2), then
  `STRAVA_CLIENT_ID=… STRAVA_CLIENT_SECRET=… pnpm cf:setup`, set the callback domain it prints, request athlete
  capacity 10, commit the updated `worker/wrangler.jsonc`.
- Local Strava testing: client id/secret → `worker/.dev.vars` (see `.dev.vars.example`).
- FTP and weight are asked at the first start; the bike is fixed (7.2 kg, CdA 0.36, 50/14, 2.105 m).
- New GPX routes: drop the file into `GPX/`, add an entry to `ROUTES` in `scripts/build-routes.mjs`, run
  `node scripts/build-routes.mjs`, commit `app/src/routes/builtin/`.
- Hardware time for `docs/HARDWARE_TESTS.md` (KICKR CORE firmware updated, Click charged).
