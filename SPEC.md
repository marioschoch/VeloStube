# VeloStube — Project Spec

Working name: **VeloStube** (Swiss German for an indoor bike). A personal, Zwift-like indoor cycling web app for Mario and up to ~10 friends.

This file is the single source of truth. Claude Code: read all of it before writing code. Keep `docs/PROGRESS.md` updated as you go.

---

## 0. Goals and scope

### In scope
- Control smart trainers over **Web Bluetooth**: every Wahoo and Tacx that speaks Bluetooth, any FTMS trainer or bike, and as many older brand protocols as possible (§4.1).
- **Every device with a browser that can reach Bluetooth**: iPhone and iPad (Safari with the beacio extension, or Bluefy), Android, Windows, Mac, Linux (§4.7).
- **Virtual shifting**, implemented in-app, for everyone: with a controller, the keyboard or on the screen (§5).
- **Structured workouts**: editor, planner/calendar, ERG mode, fixed-watt or %FTP targets, built-in FTP tests, .zwo import/export.
- **Free ride** on routes: imported **Swiss GPX** routes with swisstopo elevation, plus twelve built-in real routes (§8.3). Trainer resistance follows terrain.
- **Simple 3D worlds** (Three.js) with a few procedural Swiss-style landmarks.
- **Ride recording**, ride summary and metrics, **FIT export**, **Strava upload**.
- **Remote group riding** with **drafting** for up to 10 riders.

### Out of scope (do not build)
- Garmin Connect integration. Mario records in parallel on his Garmin Edge.
- ANT+, native apps, trainers that only speak ANT+ or need a cable.
- Public sign-up, payments, more than ~10 users.
- Photorealistic terrain or aerial imagery.

---

## 1. Hardware and environment

| Item | Notes |
|---|---|
| Wahoo KICKR CORE | BLE. Expect FTMS (current firmware). Fall back to Wahoo's legacy trainer characteristic if FTMS is absent. |
| Zwift Cog | Passive single cog, no electronics. Tooth count is configurable (default 14). |
| Zwift Click | Proprietary BLE protocol, reverse engineered by others. See §5. |
| Tacx (friends) | Current models: FTMS. Older models: FE-C over BLE. |
| BLE HR strap | Optional, standard Heart Rate service. |
| Garmin Edge | Records in parallel as a passive power/HR display only, never as trainer controller. The app must not assume it is the only BLE client. |
| Phones and tablets | iPhone/iPad (iOS 18+ for beacio) and Android; the whole ride can be controlled by touch. |
| Dev machine | **Intel Mac**, Chrome. The app must hold ~60 fps at 1080p on Intel integrated graphics with the "low" preset. |

Web Bluetooth requires a secure context: `localhost` in dev, HTTPS in production.

---

## 2. Tech stack

- **Frontend**: Vite + React + TypeScript (strict), Zustand for state, Three.js used imperatively inside one React component (no react-three-fiber for the hot path), Leaflet for the minimap, a light charting lib (uPlot or Recharts) for graphs, Dexie (IndexedDB) for local-first storage, proj4 for coordinate transforms, `@garmin/fitsdk` for FIT encoding/decoding.
- **Backend**: Cloudflare Workers with Hono, Durable Objects (multiplayer rooms, WebSocket Hibernation API), D1 (users, workouts, plans, ride metadata), R2 (FIT files, processed routes). Pages for hosting the frontend.
- **Tooling**: pnpm workspaces, Vitest, Playwright, ESLint + Prettier, wrangler.
- **UI language**: German (de-CH spelling, "ss" not "ß") by default, with a simple i18n file so English can be added.

---

## 3. Repository layout

```
/app
  src/
    ble/          transport, device registry, write queue, reconnect, debug tools
    devices/
      ftms/       FTMS trainer (control + Indoor Bike Data)
      fec/        Tacx FE-C over BLE
      wahoo/      Wahoo legacy trainer fallback
      cps/        Cycling Power Service (read-only; cadence from crank revs)
      hr/         Heart Rate
      click/      Zwift Click controller
      sim/        simulated trainer, rider, Click, HR (dev + tests)
    trainer/      Trainer interface, control loop, modes (ERG | SIM | VS)
    physics/      rider model, virtual gearing, draft model
    workouts/     model, runner, templates, .zwo import/export
    plan/         calendar planner
    routes/       GPX import, LV95 conversion, swisstopo elevation, smoothing, climbs
    world/        Three.js scene, chunks, road, terrain, landmarks, avatars, camera
    ride/         session, recorder, metrics (NP/IF/TSS), FIT export, crash recovery
    multiplayer/  WS client, clock sync, interpolation
    sync/         API client, local/remote sync
    ui/           pages, HUD, components, i18n
/worker
  src/            index.ts (Hono), room.ts (Durable Object), strava.ts, auth.ts
  migrations/     D1 SQL
/docs
  PROGRESS.md        phase status, decisions, open issues
  HARDWARE_TESTS.md  step-by-step checklist for Mario on real devices
  PROTOCOLS.md       verified byte formats + what real devices actually returned
```

---

## 4. Device layer

### 4.1 Trainer interface

```ts
type TrainerData = {
  t: number;              // ms timestamp
  powerW?: number;
  cadenceRpm?: number;
  speedKmh?: number;      // trainer-reported, if any
  hrBpm?: number;
};

type SimParams = { gradePct: number; crr: number; cwKgPerM: number; windMps: number };

interface Trainer {
  readonly kind: 'ftms' | 'fec' | 'wahoo-legacy' | 'elite' | 'kinetic' | 'cycleops' | 'bkool' | 'echelon' | 'readonly' | 'sim';
  readonly name: string;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  onData(cb: (d: TrainerData) => void): () => void;
  onConnectionChange(cb: (connected: boolean) => void): () => void;
  setErg(watts: number): Promise<void>;
  setSim(p: SimParams): Promise<void>;
  setLevel?(fraction: number): Promise<void>; // resistance 0…1
  readonly caps: { erg: boolean; sim: boolean; level?: boolean; powerRange?: [number, number] };
}
```

- **Detection order** after pairing: FTMS service `0x1826` → FE-C service → Wahoo legacy characteristic → brand protocols (Bkool, Elite, Kinetic, CycleOps, Echelon) → read-only (power or speed/cadence service, no brake). If setting one up fails, or it can't control the brake, the next one is tried. Brand protocols are marked as unconfirmed in the UI until someone rode with one.
- **Conversion** (`trainer/controller.ts`, `trainer/translate.ts`): a brake knows some of power, slope and level. What it lacks is converted from what it knows, adjusted once a second from the measured power and cadence. So every workout, hill and virtual gear works on every controllable trainer. Setting *trainer control* restricts this to one way, for trainers that claim more than they can do. A command a trainer refuses as unsupported is not sent again.
- **Live values**: power from the trainer or the power meter (setting); cadence from a cadence sensor, else trainer, else power meter; speed from the trainer, else a speed sensor. Without any power measurement the power is estimated from the speed and shown as an estimate.
- **GATT operations** run one at a time per device (browsers reject overlapping ones). Connecting is tried three times.
- **Write queue**: at most one outstanding control-point write. Wait for the response/indication, then send. Coalesce, so only the latest pending command of each type is kept. Rate limits: sim/grade updates max 4 Hz, ERG target on change, max 2 Hz.
- **Reconnect**: on `gattserverdisconnected`, retry with backoff (1, 2, 4, 8 s, then every 10 s). The ride keeps running. After reconnect, re-request control and re-apply the last mode and target. Use `navigator.bluetooth.getDevices()` for remembered devices when available (it may need a Chrome flag; document this). Otherwise show a one-click "reconnect" button.
- **Cadence fallback**: if the trainer data has no cadence, derive it from Cycling Power crank revolution data.

### 4.2 FTMS (verify every detail against the Bluetooth FTMS spec and the references in §17)

- Service `0x1826`. Characteristics:
  - Feature `0x2ACC` (read)
  - Indoor Bike Data `0x2AD2` (notify)
  - Supported Power Range `0x2AD8` (read)
  - Control Point `0x2AD9` (write + indicate)
  - Status `0x2ADA` (notify)
- **Indoor Bike Data**: 16-bit flags, then fields in this order, present by flag:
  - bit0 "More Data" is **inverted**: 0 means Instantaneous Speed (uint16, 0.01 km/h) is present
  - bit1 avg speed (uint16)
  - bit2 inst. cadence (uint16, 0.5 rpm)
  - bit3 avg cadence (uint16)
  - bit4 total distance (uint24, m)
  - bit5 resistance level (sint16)
  - bit6 inst. power (sint16, W)
  - bit7 avg power (sint16)
  - bit8 expended energy (uint16 + uint16 + uint8)
  - bit9 heart rate (uint8)
  - bit10 MET (uint8)
  - bit11 elapsed time (uint16)
  - bit12 remaining time (uint16)
- **Control Point opcodes**:
  - `0x00` Request Control (send first)
  - `0x01` Reset
  - `0x05` Set Target Power (sint16 W)
  - `0x07` Start/Resume
  - `0x08` Stop/Pause
  - `0x11` Set Indoor Bike Simulation Parameters: wind sint16 (0.001 m/s), grade sint16 (0.01 %), crr uint8 (0.0001), cw uint8 (0.01 kg/m)
  - Response: `0x80`, request opcode, result (`0x01` = success). Handle "control not permitted" by re-requesting control.

### 4.3 Tacx FE-C over BLE (verify against references)

- Nordic-UART-style service `6e40fec1-b5a3-f393-e0a9-e50e24dcca9e`, write characteristic `…fec3`, notify characteristic `…fec2`. **Verify** which of the two is TX and which is RX.
- Frames are ANT messages: `0xA4`, length, msg id (`0x4E` broadcast / `0x4F` acknowledged), channel, 8-byte payload, XOR checksum.
- Pages to implement:
  - Read: 16 (general FE data), 25 (trainer data: cadence, instantaneous power)
  - Write: 49 (target power, 0.25 W units), 51 (track resistance: grade in 0.01 % with −200 % offset, crr in 5×10⁻⁵ units), 50 (wind resistance, optional), 55 (user configuration: rider and bike weight)

### 4.4 Wahoo legacy fallback

Use Wahoo's proprietary trainer characteristic (`a026e005-0a7d-4ab3-97fa-f1500f9feb8b`, inside the Cycling Power service) only if FTMS is missing. Implement ERG and sim grade per the reference implementations, and record the verified formats in `docs/PROTOCOLS.md`.

### 4.5 Heart Rate and Cycling Power

- HR: service `0x180D`, measurement `0x2A37`. Flags bit0 selects uint8 or uint16 HR.
- CPS: service `0x1818`, measurement `0x2A63`. Flags-dependent offsets. Crank revolution data (flag bit5) = cumulative revolutions uint16 + last event time uint16 (1/1024 s). Cadence comes from deltas; handle wraparound and "no new event → cadence decays to 0 after 3 s".

### 4.6 BLE debug page (`/debug/ble`) — required, build it early

- Pick any device. List services and characteristics with their properties.
- Subscribe to notifications. Show a live hex log with timestamps and export it as JSON.
- Write arbitrary hex to any characteristic.
- This is the main tool for verifying protocols on real hardware and for the Zwift Click work.

### 4.7 Browsers and devices

- Windows, Mac, Linux, Android: Chrome or Edge. Linux needs a Chrome flag.
- iPhone and iPad have no Web Bluetooth of their own: Safari with the free **beacio** extension (iOS 18+), or the free browser **Bluefy**. Neither works in a Home Screen web app, so the app must not ask to be added there (no `apple-mobile-web-app-capable`).
- The Devices page shows the steps for the platform it runs on, and notices when Bluetooth becomes available.

---

## 5. Controllers and virtual shifting

### 5.1 Controller input

- Supported: Zwift Click, Click V2, Play and Ride, Elite Square, Cycplus BC2, ThinkRider VS200, OpenBikeControl, the buttons of the Wahoo KICKR BIKE, and gamepads (Gamepad API). Two can be paired at once (Play and Click V2 are two devices). Each has a default mapping.
- **On screen**: + and − at the gear number, and on touch screens also pause, lap, camera, skip and ±5 W.

- The Click uses Zwift's proprietary BLE protocol. Do not rely on Zwift's trainer-firmware virtual shifting. Our shifting runs in-app over FTMS/FE-C (§6.3), so it works on Tacx too.
- References: `ajchellew/zwiftplay` (protocol notes), `jonasbark/swiftcontrol` (BikeControl), `pymmog/virtual-cog` (Click handshake including ECDH + AES-CCM), `cagnulein/qdomyos-zwift`. Treat these as protocol documentation. **Write our own implementation**; don't copy GPL/AGPL code.
- Commonly documented custom service: `00000001-19ca-4651-86e5-fa29dcdd09d1`, with characteristics `…0002` (async notify), `…0003` (sync RX write), `…0004` (sync TX indicate). **Verify on the real device** with the debug page; Click generations differ.
- Expected flow per references: connect, then a "RideOn" handshake (possibly with a public-key exchange), then button-state notifications (possibly encrypted). Implement:
  - ECDH P-256 with WebCrypto.
  - AES-CCM with a small audited JS library, since WebCrypto has no AES-CCM.
  - Keep the handshake in `devices/click/` behind an interface:
    ```ts
    interface Controller {
      onButton(cb: (e: { button: string; pressed: boolean }) => void): () => void;
    }
    ```
- **Button mapping UI**: "press a button" → assign an action. Actions:
  - Shift up / shift down
  - In ERG: ±5 W
  - Skip interval, pause, lap, camera
- **Keyboard fallback is always on**: `←`/`→` shift, `↑`/`↓` ERG ±5 W. The app must be fully usable before the Click works.
- Debounce buttons (~30 ms). Auto-repeat while held (first repeat after 400 ms, then every 150 ms).

### 5.2 Virtual gears

- **24 gears**, ratios in a geometric progression from about 0.75 to 4.8 (chainring/cog equivalent). **Fixed**, not a setting.
- Default gear = the gear closest to the physical ratio.
- **Fixed standard bike** (`app/src/physics/bike.ts`, no settings): chainring 50, cog 14 (Zwift Cog), wheel circumference
  2.105 m (700×25C). Everyone rides identical equipment so times and group rides compare.
- **HUD**: big gear number plus ratio, with a small animation when shifting.

---

## 6. Physics

### 6.1 Rider model (game speed)

Integrate at 20 Hz:

```
(m_total + m_w) · dv/dt = η·P/v − [ m_total·g·(sinθ + Crr·cosθ) + ½·ρ·CdA_eff·(v + w)·|v + w| ]
```

- `m_total` = rider weight (setting) + **7.2 kg** standard road bike (fixed)
- `η` = 0.98
- `Crr` = 0.004
- `CdA` = **0.36 m²**, fixed: a road rider with the hands on the brake hoods (published hoods range ≈ 0.32–0.40 m²,
  drops ≈ 0.30–0.35 m²)
- `ρ` = 1.225·exp(−h/8500)
- Use the low-speed form `v = max(v, 0.5)` to avoid division blow-up. Allow coasting and stopping.
- `CdA_eff = CdA · (1 − draft)` (§9.4)
- `m_w` = 1.4 kg, the extra inertia of two spinning wheels
- `w` = headwind (m/s, tailwind negative) from the weather of the 3D world (§9.5), at most 3.5 m/s at rider height.
  Always 0 in group rides, so that everybody has the same conditions.
- **Bends** (`physics/corners.ts`): the rider brakes by themselves in time for the next bend. Highest speed =
  √(4.6 m/s² / curvature), 3.2 m/s² on a wet road, never below 5 m/s (3.5 m/s in a U-turn); planned braking 2.4 m/s²,
  at most 4 m/s². Straights and climbs are never affected. `session.braking` (0..1) drives the animation.
- Wind and bends only change game speed. **What the trainer gets (SIM, VS, ERG) does not change.**
- θ comes from the route grade at the rider's position.
- Game speed and position always come from **measured power**, never from trainer-reported speed.

### 6.2 Plain SIM mode (trainers with a real cassette, e.g. Tacx friends)

Send grade = road grade × **trainer difficulty** (default 50 %, configurable 0–100 %). For negative grades, apply the difficulty as well. Also send crr and cw (cw ≈ ½·ρ·CdA).

### 6.3 Virtual shifting (VS) mode

The default mode is SIM. VS can always be chosen; on trainers without a slope mode strategy B is used.

Goal: at a given cadence, the pedal resistance should feel like riding in virtual gear `r_v` on the current road.

Definitions:
- `C` = wheel circumference
- `v_virt = cadence/60 · r_v · C`
- `v_phys = cadence/60 · r_p · C`, where `r_p` = chainring/cog. Prefer the trainer-reported speed if it is available and plausible.
- `F_road(v) = m_total·g·(sinθ_eff + Crr·cosθ_eff) + ½ρ·CdA_eff·v²`, with `θ_eff` = felt grade × difficulty
- **Felt grade** (the speed is tied to the cadence, so without it every small dip or rise hit the legs at once):
  - *Momentum*: the road grade passes a first-order filter with the time constant of the bike's speed response,
    `τ = m_total / (P/v² + ρ·CdA_eff·v)` at `v = v_virt` (clamped 1.5–15 s): ≈ 15 s on the flat at 30 km/h, ≈ 4 s on
    a steep climb. Short dips and rises are carried, a sustained grade is felt in full.
  - *Descents count half* (as in Zwift), on top of the difficulty.

Required trainer force at the wheel, so pedal power matches the virtual gear:

```
F_tr = F_road(v_virt) · r_v / r_p
P_req = F_road(v_virt) · v_virt
```

Implement two selectable strategies:

- **A (default): feed-forward grade.** Solve for the grade `g_send` such that the trainer's own sim model produces `F_tr` at `v_phys`:
  - Assume the trainer model `F = m_tr·g·(sin g + crr_s·cos g) + cw_s·v²`, using our sent `crr_s` and `cw_s`, with `m_tr` an **estimated** trainer-internal mass (start at 83 kg).
  - Add an **online estimator**: recursive least squares on samples of (measured P / v_phys, sin(g_send), v_phys²), fitted through the trainer's response lag in the power domain (P ≈ LPF(a·sin g·v + b·v + c·v³)) so a grade that keeps changing does not bias it. It corrects `m_tr` and an offset, so the feel converges on real hardware.
  - Clamp `g_send` to the trainer's limits (−10 %…+20 %).
  - Update at 4 Hz with light smoothing.
- **B (fallback): cadence-driven ERG.** Target = `P_req(cadence)`, updated at 4 Hz and low-pass filtered.

Requirements:
- A shift must be felt within ~0.5 s.
- Log `(cadence, gear, g_send, measured P, P_req)` to a debug overlay and the ride file, for tuning.

### 6.4 ERG mode

- Target from the workout runner (§7). Shift buttons adjust ±5 W.
- **Low-cadence protection**: if cadence < 50 for 3 s, ramp the target down to 50 %. Restore it over 10 s once cadence > 70.

### 6.5 Tests

- Steady-state speed for a known P, mass and grade must match a numeric solve.
- In VS mode, the force identity must hold.
- The estimator must converge on a simulated trainer whose `m_tr` differs from our initial guess.

---

## 7. Workouts and planning

### 7.1 Model

```ts
type Target = { type: 'ftp'; pct: number } | { type: 'watts'; w: number };
type Step =
  | { kind: 'steady'; durationSec: number; target: Target; cadence?: number; label?: string }
  | { kind: 'ramp';   durationSec: number; from: Target; to: Target; label?: string }
  | { kind: 'repeat'; times: number; steps: Step[] }
  | { kind: 'free';   durationSec: number; label?: string };   // SIM/VS, no target
type Workout = { id: string; name: string; description?: string; tags: string[]; steps: Step[]; updatedAt: number };
```

### 7.2 Runner

- Flattens the steps into a timeline. Updates the ERG target every second (ramps interpolate).
- Controls: pause, skip interval, extend +1 min, global intensity offset (±1 % steps), ERG on/off toggle. With ERG off, switch to VS and show the target only.
- Shows the current target, the next interval, an interval countdown and a whole-workout graph with position.
- Auto-laps at interval boundaries.
- Workouts can be ridden **on any route**: the world moves using physics, the trainer is in ERG. They can also run in a minimal "workout view" without 3D.

### 7.3 Editor

- Block palette (warmup ramp, steady, interval set, cooldown ramp, free ride). Drag to reorder. Edit duration and target (%FTP **or** fixed watts per block).
- Live chart preview colored by zone. Shows total time, estimated TSS and IF.
- Duplicate, delete, import/export .zwo.

### 7.4 Planner

- Week and month calendar. Drag a workout onto a day. Mark planned rides as done (linked to the ride) or skipped.
- The home page shows "today's workout" with a one-click start.

### 7.5 Built-in templates

- **Ramp test**:
  - 5 min warm-up @ 100 W, then steps of 1 min starting at 100 W, +20 W per step.
  - Ends when cadence < 50 for 5 s, or on a manual stop.
  - FTP = 0.75 × best 1-min power. Counts only when ridden to exhaustion (the cadence criterion ended it); the new
    FTP is **applied automatically** and shown in the summary.
- **20-min FTP test**:
  - Warm-up 20 min with 3×1 min high-cadence efforts, 5 min hard, 10 min easy.
  - 20 min **all-out in VS mode**, not ERG (flat grade, rider shifts).
  - Cooldown. FTP = 0.95 × 20-min average power. Counts only if the block was ridden for ≥ 19 min; applied
    automatically.
- **FTP rule**: the rider enters the FTP **once**, on the first start (before any other screen; a logged-in rider on a
  new device waits for the first sync instead). After that the FTP is read-only and changes **only** through a
  completed FTP test.
- **Also include**:
  - Endurance 60'
  - Sweet Spot 3×12'
  - Threshold 2×20'
  - VO2max 5×3'
  - Recovery 30'
  - Race openers

### 7.6 .zwo import/export

Map Warmup, Cooldown, SteadyState, IntervalsT, Ramp and FreeRide. In .zwo, power values are fractions of FTP. Ignore unsupported elements, with a warning listing them.

---

## 8. Routes (Swiss GPX)

### 8.1 Import pipeline

1. Parse GPX (`trk`/`trkseg`/`trkpt`, or `rte`/`rtept`) plus named waypoints.
2. Convert WGS84 → **LV95 (EPSG:2056)** with proj4. LV95 is metric, so use E/N directly as world x/z.
3. Resample to 10 m spacing along the path.
4. Get elevation from the **swisstopo profile API** (`api3.geo.admin.ch/rest/services/profile.json`, LV95, `sr=2056`):
   - Check the docs for point and geometry limits; chunk requests and respect them.
   - Cache by route hash.
   - If CORS blocks the request, proxy it through the Worker (`/api/elevation`).
   - Fall back to GPX `<ele>` if outside Switzerland or the API fails.
5. Smooth: median filter (5) then Gaussian (σ ≈ 30 m). Compute grade over a ±25 m window and clamp to ±25 %.
6. Derived data: total distance, total ascent, climbs (≥500 m long, ≥3 % average) with start/end/average grade, a loop flag (start and end within 100 m **and** the route arrives heading the way it left; a route that ends at its start but arrives from the opposite direction is an out-and-back, not a loop).
7. Store the processed route `{points: [{d, x, y, z, grade, lat, lon}], climbs, waypoints, meta}`. Save locally, and to R2 when logged in.

### 8.2 Route behavior

- Loop routes repeat with a lap counter.
- One-way routes end with a "finish" screen; offer "turn around".
- Built-in one-way routes can have a **portal** (`RouteMeta.portal`): a glowing ring over the road at the finish that
  puts the rider back at the start, at the same speed, in the next lap. No finish screen; the picture is covered while
  the start is built (≈ 1–4 s, riding goes on). Distances in a group run on through it as on a loop. The jump counts
  neither as climbing nor as distance (summary, FIT laps). The recorded positions do jump, so a map drawn from the FIT
  file shows a straight line from the finish to the start.
- Out-and-back routes (start = finish, e.g. up a pass and back down) are one-way routes that finish at the start.
  Their U-turn is ridden on the road: riders swing from their lane to the opposite lane on a rounded road end.
- Route lists label routes as *Rundkurs*, *Hin und zurück*, *Einweg* or *Einweg mit Portal zum Start*.

### 8.3 Built-in routes

- **Real routes from `/GPX`**, all baked into the app so they work offline (the former synthetic demo loop is gone):
  *Rund um den Zugersee* (36.3 km loop from Zug, ≈ 200 m, the default route) and *Nods – Chasseral – Nods*
  (21.4 km, ≈ 720 m, out-and-back with the U-turn at the summit), followed by ten well-known Swiss road rides:

  | Route                                   | Kind   |   km | Climbing |
  | --------------------------------------- | ------ | ---: | -------: |
  | Zürich – WM-Runde 2024                  | loop   | 26.9 |    475 m |
  | Lavaux – Corniche und Genfersee         | loop   | 23.3 |    315 m |
  | Lugano – Morcote – Lugano               | loop   | 25.3 |   390 m |
  | Rund um den Lac de Joux                 | loop   | 21.8 |    145 m |
  | Albispass – Türlersee – Buchenegg       | loop   | 23.7 |   620 m |
  | Appenzell – Trogen – Gais               | loop   | 31.1 |    555 m |
  | Sarnen – Brünig – Meiringen             | portal | 30.9 |    655 m |
  | Andermatt – Oberalp – Disentis          | portal | 32.4 |    630 m |
  | Solothurn – Weissenstein – Balmberg     | loop   | 34.3 |   1275 m |
  | Meiringen – Grosse Scheidegg – Grindelwald | portal | 28.5 | 1385 m |

  Each of the ten has hand-made **landmarks** (`app/src/world/landmarks/<slug>.ts`): buildings and monuments the ride is
  known for, modelled from simple painted parts at their real position; the map's generic building there is left out.

  The Zürich track is the organisers' GPX; the others were planned on OpenStreetMap roads (`track: 'osm'`, credited on
  the map). The landing page shows the first two routes. `node scripts/build-routes.mjs` samples
  swisstopo once (elevation every ≤ 10 m along the track) and builds the terrain with the same code the browser
  uses for imported routes (§8.5, detail *high*), then writes `app/src/routes/builtin/`. The 3D world for these routes
  is the **real terrain**: 400 m tiles at 10 m around the rider with the road corridor carved in, forests from the
  land-cover map as instanced trees, far blocks out to ≈ 15 km (lakes included), and landmarks such as the Chasseral
  transmitter. Imported GPX routes get their real terrain in the browser (§8.5); until then, and outside Switzerland, they keep the generated strip world. A corrected track that stays inside the existing
  terrain can be rebuilt with `--route-only` (the terrain file is kept and checked to still cover the track).
- Where the GPX has its own elevation, short local disagreements with the swisstopo profile (> 2.5 m: underpasses
  under railway embankments, bridges) take the GPX elevation, shifted to the swisstopo level.
- Tracks without their own elevation use `GPX/structures.json`: the tunnels, galleries and bridges under the track from
  OpenStreetMap, where the terrain model shows the hill above or the valley below. The road runs evenly between their
  ends; short dips (≤ 70 m, > 3 m deep, e.g. a culvert) are levelled as well.
- **Detail *high* for every route** (built-in and imported): 10 m / 50 m elevation grids, land cover at 5 m (coarser
  only where a route is too large), and from the swisstopo base-map vector tiles the real **buildings** (swissTLM3D
  footprints with heights; window bands per floor, gable roofs on simple houses, flat roofs otherwise), **single
  trees** and **town signs**; near tiles at 5 m vertices, sun glints on lakes. Older imported terrains (*standard*:
  20 m / 100 m, no features) still load; the routes page offers to rebuild them.
- **Town signs** (Ortstafeln, signal 4.27 / 4.28): blue with the name, the end sign with the red bar, on the right
  where the route enters and leaves a locality. Derived, not surveyed (no open data has the real sign positions):
  built-up = residential and similar land use of the base map along the track, gaps ≤ 300 m bridged, stretches
  < 250 m ignored; named after the nearest city / town / village within 1.5 km (hamlets count 2.5× the distance);
  a different place inside one stretch for ≥ 400 m gets leave + enter signs at the seam; no sign where the route
  starts or ends in town. Stored in the terrain file (LV95 + distance on the build track) and snapped to the course
  at runtime, so on an out-and-back each direction has its own signs.

### 8.4 UI

- **Minimap**: Leaflet with **swisstopo WMTS** tiles (color pixel map), with the required attribution, the rider dot and other riders.
- **Elevation profile**: the whole route, a position marker, highlighted climbs, and the next 2 km zoomed in.

---

### 8.5 Imported routes with real terrain, public routes

- **Trim before import**: after choosing a GPX file the rider names it and can cut up to 20 km off the start and the
  end (map: kept part red, cut parts grey). Cut parts and waypoints closer to them than to the kept track are
  dropped before anything is stored, so they are never synced or proposed. A trimmed loop becomes a one-way route.
- **Real terrain in the browser** (Web Worker, `app/src/routes/terrain/`): same file format and swisstopo sources as
  the build script (which runs it), detail *high*, built right after the import (Swiss routes only). The near grid
  (10 m) is only fetched within 2.3 km of the track (the rest comes from the far grid), near land cover only where
  the track is within 2.5 km, vector tiles within 2.3 km; grid spacings grow for very large routes (near ≤ 50 m,
  far ≤ 400 m), beyond that the route keeps the generated world. Chasseral: ≈ 440 requests, ½ min, 0.9 MB;
  Zugersee: ≈ 1000 requests, 1–6 min depending on swisstopo, 2.2 MB. Stored in IndexedDB
  (`terrains`), not synced: another device rebuilds it with one click.
- **Proposals for everyone**: a logged-in rider proposes an imported route that has its terrain. The browser uploads
  route JSON + terrain file; the Worker only stores them (R2 `submissions/<id>/`, D1 `route_submissions`), so this
  stays within the Workers Free CPU limit. **5 proposals per rider per 24 h** (the admin is exempt), one open
  proposal per route. Each proposal e-mails the admin (Email Routing `send_email` binding from
  `routen@velostube.cc` to the verified `ADMIN_EMAIL`) with a link to **/admin/routen**: map with start and end,
  profile, terrain check, rename, approve / reject with a reason / withdraw later. Admins are `ADMIN_USER_IDS`.
- **Public routes** (`GET /api/public-routes`, no login) appear for everyone after the built-in ones, marked *Für alle*,
  id `public-<submission id>`; route and terrain are cached in IndexedDB on first use (offline afterwards) and work
  in group rides. Withdrawn routes disappear from the list. The proposer's own copy (matched by `sourceRouteId`) is
  then replaced by the public route in their list and can no longer be deleted; after a withdrawal it is back.

## 9. World (Three.js)

### 9.1 Scene basics

- Coordinates: x = E − originE, z = −(N − originN), y = height. The origin is the route start.
- **One renderer for every route.** It needs a `TerrainData`: the real swisstopo landscape (built-in, public and
  imported Swiss routes, §8.5) or, abroad, one generated from the track (`world/synth.ts`): hills that meet the road
  exactly, woods, fields, villages with a church, lakes. An uploaded route therefore looks as good as a built-in one
  without anybody touching it.
- Everything is placed by rules from a seed (hash of the route id), so all riders see the same world.
- Only what lies ahead exists. Road, roadside, ground tiles, houses, trees and plants are built in small time slices
  (`JobQueue`, 3–5 ms per frame) and **freed 90 m behind the rider**. The canvas fades in once the surroundings are
  complete.
- **Repeated road** (the way back of an out-and-back, the stem of a lollipop): stretches that run within 5 m of, and
  parallel to, earlier route for ≥ 50 m are the same road. It is built once, by the 100 m piece of the first pass.
  Its signs (km markers) stand on that road and face their own riders. Hairpin legs are never merged.
- Re-center the origin if the rider gets more than 20 km from it.

### 9.2 Landscape

- **Ground**: tiles around the rider plus a coarser mesh to 7 km; one shader paints meadows, mown stripes, crops,
  fallow, forest floor, gardens, rock, snow and wetness. Fields are parcels computed identically in the shader and in
  TypeScript (`fields.ts`), so wheat stands on the wheat field.
- **Horizon**: the real relief of Switzerland (swisstopo DHM25 / 200 m), noise hills abroad.
- **Road**: asphalt of different age, repairs, lane markings, cycle lanes and pavements in towns, puddles, snow tracks.
- **Trees** (8 kinds) as models near the rider and two-triangle pictures further away; grass, flowers, crops and
  reeds by the road, chosen by land use and altitude; everything moves in the wind.
- **Buildings**: 18 Swiss styles chosen from footprint, height, density and altitude (chalet, Riegelhaus, old town,
  farm, apartments, church …), with real façade textures, shutters, balconies, and lit windows in the evening.

### 9.3 Life and landmarks

- Cows, sheep, horses, goats, deer, storks, birds of prey, butterflies, hikers, farmers and spectators; fences, walls,
  bales, benches, wayside crosses, post-bus stops; oncoming traffic (solo rides only), boats, balloons, paragliders.
- At each climb: a start banner (length, average grade) and a summit sign with a Swiss flag. Km markers, town signs,
  a start/finish arch, named GPX waypoints as wooden signposts.
- **Assets are our own**, modelled by the Blender scripts in `tools/world-assets/` (`node scripts/build-world-assets.mjs`),
  plus CC0 photo textures and skies from Poly Haven. No other external models.

### 9.4 Avatars, camera, weather

- **Avatars**: a skinned cyclist and bike. Feet follow the pedals at the real cadence; leaning into bends, standing on
  climbs, sprinting, tucking, coasting, braking and a foot down when stopped follow from power, speed and grade.
  Rider color, name tag.
- **Draft model** (applied in §6.1). For riders ahead on the same route with gap `g` (route distance):
  - Full effect at g ≤ 1.5 m: reduction = 0.30
  - Linear falloff to 0 at 8 m
  - With several riders ahead: max reduction + 0.05 bonus, capped at 0.40
  - All constants configurable
  - Show "Windschatten 27 %" in the HUD
- **Camera**: smoothed chase cam (default), high cam, first-person. Toggle with `C`.
- **Weather** (setting `weather`): automatic, fair, clear, evening, cloudy, rain, fog, snow. Photographed skies light the
  scene; sun, haze, wetness, snow cover, wind and precipitation follow and blend over 25 s. Automatic weather comes from
  route + date and changes about every quarter of an hour; mostly fine, never rain at the start, never snow.

### 9.5 Performance

- Instancing everywhere, shared materials, merged geometry per piece. "low" stays around 150 draw calls and 200–350 k
  triangles.
- Presets low / medium / high: view distances, plant density, shadow map (low: 1024², redrawn only every 5 m of
  riding), multisampling.
- **Governor** (`world/fps.ts`): below 53 fps the render resolution drops step by step to the preset's minimum and comes
  back when there is room. Only when that is not enough (< 45 fps for 5 s) is the preset lowered; below "low" there is an
  emergency gear without shadows, remembered per computer. Never more than 60 pictures a second.
- Nothing may accumulate: geometry, textures and memory stay constant however long the ride is.
- Target 60 fps on Intel integrated graphics at "low".
- `app/lab/*.html` (dev server only) shows the world, a rider, animals, plants or buildings alone, for checking pictures.

---

## 10. Ride session, recording and metrics

### 10.1 Recording

- Physics at 20 Hz, recorder at 1 Hz.
- Each sample: timestamp, power, cadence, HR, game speed, distance, altitude, lat/lon (from the route), grade, gear, mode, VS debug values.
- **Auto-pause** when power = 0 and cadence = 0 for 3 s (toggle in settings). Manual pause too.
- **Crash safety**: persist samples to IndexedDB every 10 s. On reload, offer to resume or save the unfinished ride.

### 10.2 Summary page

- Duration, distance, elevation gain, average/max/normalized power, IF, TSS (FTP from settings), average/max HR, kJ.
- Time in zones (Coggan, 7 zones), power curve bests (5 s, 1 min, 5 min, 20 min).
- Charts: power, HR, cadence, elevation.

### 10.3 FIT export

Use `@garmin/fitsdk` Encoder. Messages:
- file_id: type activity, manufacturer development (255) — **do not spoof Garmin**
- device_info, event start/stop
- record (1 Hz)
- lap (per interval or manual)
- session: sport cycling, sub_sport virtual_activity
- activity

Requirements:
- Round-trip test with the Decoder.
- A ".fit herunterladen" button on the summary page.

---

## 11. Strava

### 11.1 Auth

- **Login = Strava OAuth** (scopes `activity:write,read`). The Worker exchanges the code and refreshes tokens.
- Store tokens in D1, encrypted with a Worker secret.
- Session: signed HttpOnly cookie.
- **Guest mode** works fully locally: everything except Strava and multiplayer.

### 11.2 Upload

- `POST /api/v3/uploads` with the FIT file, `data_type=fit`, name, description, `trainer=1`, `external_id=<rideId>`.
- Poll `GET /uploads/{id}` until there is an activity id or an error. Show a link to the activity.
- Title: `<route name> - velostube.cc` (without a route: the workout's name).
- Pictures: the 3D world is captured at 30 s, 1, 2, 4 … min; the last two stay with the ride (on this device). They
  are added to the activity when Strava offers photo slots to this app (partner feature, PROTOCOLS.md §8); otherwise the
  summary page saves them and opens the activity's edit page for the rider to add them.

### 11.3 Policy and compliance

- **Upload setting**: auto / ask / off. **Default "ask"**: Mario also records on his Edge, and Edge → Garmin → Strava would create duplicates.
- **Deauthorization webhook**, required by Strava's API terms: `GET /api/strava/webhook` answers the challenge; `POST` deletes the tokens on deauthorization.
- Follow Strava brand guidelines: an official-style "Connect with Strava" button and correct attribution.
- The app starts in single-player mode. Mario raises the capacity to 10 in his Strava API dashboard. Note this in `HARDWARE_TESTS.md` / setup docs.

---

## 12. Multiplayer

### 12.1 Rooms

- One **Durable Object per room** (WebSocket Hibernation API), max 10 riders.
- The host creates a room: picks a route (uploaded to R2 so joiners can download it) and shares an invite link `/join/<code>`.
- **Lobby**: riders, device-ready status. The host starts a 10 s countdown, and everyone starts at d = 0.

### 12.2 Messages (JSON, small)

- Client → server, 5 Hz: `{seq, tClient, d, v, p, cad, hr, lap}`
- Server → clients, 10 Hz: `{tServer, riders: [{id, name, color, d, v, p, cad, hr, lap, tSample}]}`
- Ping/pong every 2 s for clock offset and RTT.

### 12.3 Interpolation and display

- Remote position estimate = `d + v·(now − tSample)` (offset-corrected).
- Rendered position chases the estimate with critically damped smoothing. Snap only if the error is > 20 m.
- Lateral lane offsets so avatars don't overlap.
- A rider list with gaps (+/− seconds).
- Disconnected riders fade after 15 s. Rejoin resumes their position.

### 12.4 Drafting

Computed locally from the interpolated positions (§9.4). Riders count only on the same lap.

---

## 13. Data and sync

- **Local-first** in Dexie: settings, workouts, plans, routes, rides (samples + summary + FIT blob).
- When logged in, sync to D1/R2: last-write-wins by `updatedAt`. FIT files and processed routes go to R2.
- **D1 tables**: users, strava_tokens, workouts, plans, routes (meta + R2 key), rides (summary + R2 key + strava_activity_id), rooms (optional).
- **Settings**: display name, rider weight, colour, trainer difficulty, VS strategy (A/B), default mode, auto-pause,
  upload policy, quality preset, language. The FTP is shown read-only (§7.5). Bike weight, CdA, gears, wheel and
  draft are fixed values, not settings.

---

## 14. UI

### 14.1 Pages

- **Start**: today's planned workout, quick actions (free ride, workout, group ride), last rides
- **Geräte**: pairing for trainer, power meter, cadence, speed, HR and two controllers; status and battery where available; button mapping
- **Fahren**: route or workout selection, then the ride screen
- **Ride screen / HUD**:
  - Power (3 s average), cadence, HR, speed, distance, elevation, time, gear (VS)
  - Draft %, interval panel, elevation profile, minimap, rider list
- **Workouts**: library, editor
- **Kalender**: planner
- **Routen**: GPX import with progress, list, preview map + profile
- **Fahrten**: history, summary, FIT download, Strava status
- **Gruppenfahrt**: create/join room, lobby
- **Einstellungen**: settings from §13

### 14.2 Design and shortcuts

- Light theme with one accent (red); the ride screen is dark. **Huge numbers** readable from 2–3 m on the bike.
  Large click targets.
- Shortcuts:
  - Space: pause
  - ←/→: shift
  - ↑/↓: ERG ±5 W
  - L: lap
  - C: camera
  - Esc: menu

---

## 15. Development and testing

- **Simulator** (`?sim=1`, also the default in tests). Claude Code cannot use Bluetooth, so this is how everything gets built and verified.
  - **Simulated trainer**: reacts to ERG/sim commands with first-order lag (τ ≈ 1 s) and a configurable hidden `m_tr`.
  - **Simulated rider**: scripted or keyboard-controlled power and cadence.
  - **Simulated Click**: keyboard. **Simulated HR**.
- **Vitest unit tests**:
  - FTMS/FE-C/CPS/HR parsers and encoders, using byte fixtures written from the specs
  - Physics steady state; VS force identity; estimator convergence
  - Workout flattening and ramps; .zwo round-trip
  - GPX parse, resampling and smoothing; LV95 conversion against known points
  - NP/IF/TSS on known series; FIT round-trip
- **Playwright E2E** (sim devices): pair, run a 3-minute workout, finish, check the summary, download the FIT; import a GPX fixture; free ride for 1 minute.
- **Multiplayer test**: two browser contexts against `wrangler dev`. Check that positions sync and drafting kicks in when one rider sits behind the other.
- Strict TypeScript, ESLint, Prettier. Small, focused commits per feature.

---

## 16. Phases and acceptance criteria

Work through these in order. After each phase: tests green, commit, update `docs/PROGRESS.md`. **Don't stop for hardware.** Build against the simulator, mark hardware-dependent items "unverified" in `PROGRESS.md`, and add precise steps to `docs/HARDWARE_TESTS.md`.

| Phase | Content | Done when |
|---|---|---|
| P0 | Scaffold: pnpm workspace, app + worker, lint/test/CI scripts, i18n, routing, dark theme | `pnpm dev` runs app + worker; tests run |
| P1 | Device layer: FTMS, CPS, HR, Wahoo-legacy fallback, write queue, reconnect, simulator, **BLE debug page**, basic HUD | Sim trainer responds to ERG/sim commands; parser tests pass; debug page works with a sim device |
| P2 | Ride session, recorder, crash recovery, metrics, summary page, FIT export | E2E: ride, summary, valid FIT (decoder round-trip) |
| P3 | Workouts: model, runner, editor, templates incl. both FTP tests, .zwo, planner | E2E: plan a workout, start from home, finish; FTP proposal after ramp test in sim |
| P4 | Routes + physics + world: GPX pipeline with swisstopo, built-in route, Three.js world, landmarks, minimap, elevation profile, SIM mode | Free ride on the default route and imported GPX fixture; trainer gets grade updates; ≥55 fps "low" in headless benchmark proxy |
| P5 | Virtual shifting (A + B, estimator), Click module behind a flag, button mapping, keyboard fallback | Sim: shifting changes required power as specified; estimator converges; Click handshake code + unit tests from reference vectors where available |
| P6 | Backend: auth via Strava, D1/R2 sync, Strava upload + webhook, elevation proxy if needed | Mocked-Strava integration tests pass; upload flow works in dev with real credentials when provided |
| P7 | Multiplayer: Durable Object rooms, lobby, interpolation, avatars, drafting, rider list | Two-context E2E: both riders visible, draft % > 0 when behind |
| P8 | Tacx FE-C, polish, quality presets, deploy scripts for Pages + Workers, setup README | README lets Mario deploy from scratch; FE-C encoder/decoder tests pass |

---

## 17. Protocol references (documentation only; write our own code)

- Bluetooth SIG: Fitness Machine Service (FTMS), Cycling Power, Heart Rate specs
- `dvmarinoff/Auuki` — Web Bluetooth trainer app: FTMS, FE-C over BLE, Wahoo
- `cagnulein/qdomyos-zwift` — many trainers, Zwift Click/Play, FTMS virtual shifting
- `ajchellew/zwiftplay` — Zwift Play/Click protocol notes
- `jonasbark/swiftcontrol` (BikeControl) — Zwift Click support
- `pymmog/virtual-cog` — KICKR CORE + Click, handshake (ECDH/AES-CCM)
- GoldenCheetah — Wahoo legacy KICKR commands
- swisstopo / geo.admin.ch API docs — profile service, WMTS tiles
- Strava API docs — uploads, webhooks, brand guidelines
- Garmin FIT SDK (`@garmin/fitsdk`)

---

## 18. Known risks

1. **Zwift Click protocol**: proprietary, may differ by Click generation, may change. Mitigation: keyboard fallback, debug page, isolated module.
2. **Virtual shifting feel**: the trainer-internal model is unknown. Mitigation: estimator + strategy B + debug logging.
3. **KICKR CORE FTMS** depends on the firmware. Mitigation: Wahoo legacy fallback; Mario updates the firmware via the Wahoo app.
4. **swisstopo API limits / CORS**. Mitigation: chunking, caching, Worker proxy, GPX fallback.
5. **Web Bluetooth quirks** (device chooser per pairing, `getDevices` behind a flag). Mitigation: one-click reconnect UX.
6. **Intel GPU performance**. Mitigation: presets, auto-downgrade, instancing.

---

## 19. What Mario needs to provide

- **Strava API app** (needs a Strava subscription): client ID + secret, set as Worker secrets. Set the callback domain. Raise capacity to 10 in the dashboard.
- **Cloudflare**: `wrangler login`. Create D1, R2 and the Durable Object binding (Claude Code writes the config and commands).
- **Bike data**: chainring size, rider weight, FTP estimate.
- **Hardware**: KICKR CORE firmware updated (Wahoo app). Click charged. Time on the bike to run `docs/HARDWARE_TESTS.md`.
