# Swizt — Progress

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
| P8    | Tacx FE-C, polish, quality presets, deploy scripts, README                                              | ⬜     |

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
- Group page: create room (route uploaded to R2; the demo loop is generated locally by everyone), join by code
  or `/join/<code>`, lobby with ready toggles, trainer status, invite link, countdown → ride.
- Tests: +4 worker tests (lobby/start/countdown/broadcast/ping/rejoin/room full/auth), +7 unit tests
  (interpolation, clock sync, lanes), **two-context Playwright E2E against `wrangler dev`**
  (`SWIZT_E2E_WORKER=1 pnpm e2e e2e/multiplayer.spec.ts`): both riders visible, draft > 0 for the rider behind.

## Decisions

| #   | Decision                                               | Why                                                                          |
| --- | ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| D1  | TypeScript **6.0** (not 7.0)                           | typescript-eslint supports `<6.1`; TS 7 (native) has no JS API yet.          |
| D2  | Vitest **4.1** everywhere                              | `@cloudflare/vitest-plugin` (renamed from vitest-pool-workers) needs ^4.1.   |
| D3  | Worker `compatibility_date` 2026-10-01                 | Must be ≤ the bundled workerd's max date; bump with wrangler.                |
| D4  | Extra workspace package `shared/`                      | Multiplayer message types used by both app and Durable Object; avoids drift. |
| D5  | Extra app folders `store/` (Zustand) and `db/` (Dexie) | Not in SPEC §3 layout but needed; everything else follows §3.                |
| D6  | English is a partial dictionary falling back to German | SPEC asks for "a simple i18n file so English can be added".                  |
| D7  | Routes use German paths (`/geraete`, `/fahren`, …)     | Matches the German UI; `/debug/ble` and `/join/<code>` as in the SPEC.       |
| D8  | Simulator = fake GATT devices speaking real bytes      | Exercises the real FTMS/CPS/HR code paths; the debug page works on them.     |
| D9  | FE-C implemented in P1 (not P8)                        | Needed by the detection order; formats were already verified.                |
| D10 | FE-C reserved bytes sent as `0xFF`                     | ANT+ FE-C profile; Auuki uses `0x00`. 🔬 confirm on a Tacx.                  |
| D11 | FTMS sends Request Control, then Start/Resume once     | Harmless on KICKR; some Tacx need Start before targets.                      |

## Open issues

- None yet.

## Needs Mario

- Strava API app (client id/secret) → `worker/.dev.vars` (see `.dev.vars.example`) and Worker secrets.
- `wrangler login`, then create D1 + R2 (commands in README, P8).
- Bike data: chainring teeth, rider weight, FTP (defaults: 50T, 75 kg, 250 W).
