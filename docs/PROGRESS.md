# Swizt — Progress

Status legend: ✅ done & tested · 🟡 done, **unverified on real hardware** · ⏳ in progress · ⬜ not started

## Task list (SPEC §16)

| Phase | Content                                                                                                 | Status |
| ----- | ------------------------------------------------------------------------------------------------------- | ------ |
| P0    | Scaffold: pnpm workspace, app + worker, lint/test/CI, i18n, routing, dark theme                         | ✅     |
| P1    | Device layer: FTMS, CPS, HR, Wahoo legacy, write queue, reconnect, simulator, BLE debug page, basic HUD | ⬜     |
| P2    | Ride session, recorder, crash recovery, metrics, summary, FIT export                                    | ⬜     |
| P3    | Workouts: model, runner, editor, templates (both FTP tests), .zwo, planner                              | ⬜     |
| P4    | Routes + physics + world: GPX/swisstopo, demo route, Three.js, landmarks, minimap, profile, SIM         | ⬜     |
| P5    | Virtual shifting A + B, estimator, Click (flag), button mapping, keyboard                               | ⬜     |
| P6    | Backend: Strava auth, D1/R2 sync, Strava upload + webhook, elevation proxy                              | ⬜     |
| P7    | Multiplayer: DO rooms, lobby, interpolation, avatars, drafting, rider list                              | ⬜     |
| P8    | Tacx FE-C, polish, quality presets, deploy scripts, README                                              | ⬜     |

## Phase log

### P0 — Scaffold ✅

- pnpm 12 workspace: `app` (Vite 8 + React 19 + TS strict), `worker` (Hono + DO + D1 + R2), `shared` (wire types).
- `pnpm dev` runs Vite (5173, proxies `/api` incl. WebSockets) and `wrangler dev` (8787) together. Verified.
- Vitest (app: node env + fake-indexeddb; worker: `@cloudflare/vitest-plugin` in workerd), Playwright E2E
  (`app/e2e`), ESLint flat config, Prettier, GitHub Actions CI.
- German (de-CH) UI strings with an English partial fallback file; routing for all pages in SPEC §14.1; dark theme.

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

## Open issues

- None yet.

## Needs Mario

- Strava API app (client id/secret) → `worker/.dev.vars` (see `.dev.vars.example`) and Worker secrets.
- `wrangler login`, then create D1 + R2 (commands in README, P8).
- Bike data: chainring teeth, rider weight, FTP (defaults: 50T, 75 kg, 250 W).
