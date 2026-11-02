# Hardware tests — checklist for Mario

Everything in Swizt was built and tested against the simulator only. These steps verify it on real devices.
Run them in order; each step says what to look for and what to send back (usually a JSON export from
`/debug/ble`, which you can paste into `docs/PROTOCOLS.md` §10).

## 0. Preparation

1. Update the KICKR CORE firmware with the Wahoo app (FTMS support depends on firmware). Close the Wahoo app
   and Zwift afterwards so they don't hold the BLE connection. Charge the Zwift Click.
2. Use **desktop Chrome** on the Intel Mac. Start Swizt with `pnpm dev` and open `http://localhost:5173`
   (Web Bluetooth needs `localhost` or HTTPS).
3. Optional, for automatic reconnect of remembered devices: open
   `chrome://flags/#enable-web-bluetooth-new-permissions-backend`, set **Enabled**, restart Chrome.
4. The Garmin Edge may stay connected to the KICKR as a passive display — that's expected and fine. If pairing
   fails, temporarily disable the Edge's "trainer control" for the KICKR.

## 1. KICKR CORE — services and raw FTMS (BLE debug page)

1. Open `http://localhost:5173/debug/ble`, click **Gerät wählen**, pick the KICKR CORE.
2. Expected: services include `0x1826 Fitness Machine` and `0x1818 Cycling Power`. Under FTMS you should see
   `0x2acc`, `0x2ad2`, `0x2ad8`, `0x2ad9`, `0x2ada`. Note whether `a026e005-… Wahoo Trainer (legacy)` is listed too.
3. Click **Abonnieren** on `0x2ad2 Indoor Bike Data` and pedal. Expected: `notify` lines several times per
   second. Write down the first two bytes (flags). Typical: `44 00` (speed + cadence + power).
4. Click **Abonnieren** on `0x2ad9 FTMS Control Point`, type `00`, click **Schreiben**.
   Expected: `notify … 80 00 01` (Request Control = success).
5. Type `05 96 00`, **Schreiben** → expect `80 05 01`; the trainer holds **150 W** (ERG) while you pedal.
6. Type `11 00 00 f4 01 28 33`, **Schreiben** → expect `80 11 01`; resistance feels like a **5 % climb**.
7. Click **Log als JSON exportieren** and paste the file content (or the interesting lines) into
   `docs/PROTOCOLS.md` §10. ✅ when steps 2–6 match.

## 2. KICKR CORE — Devices page (ERG, SIM, reconnect)

1. Go to **Geräte**, click **Koppeln** in "Smart-Trainer", pick the KICKR.
   Expected: badge **Verbunden**, text `… · FTMS`. The big numbers show power, cadence and speed while pedalling.
2. ERG: set the slider to 200 W, click **ERG 200 W setzen**. Expected: power settles at ~200 W within ~2–3 s even
   if you change cadence (80→100 rpm).
3. SIM: set **SIM Steigung** to 6 %, click the button. Expected: noticeably heavier; at 0 % light again.
4. Cadence fallback: if the cadence number stays at 0 while pedalling, note it — Swizt switches to the Cycling
   Power crank data after 3 s; the cadence should appear after that.
5. Reconnect: while connected in ERG 200 W, unplug the KICKR for ~5 s and plug it back in.
   Expected: badge **Verbindung verloren – verbinde neu … (n)**, then **Verbunden** again within ~20 s, and ERG
   200 W is active again without touching anything. If it stays disconnected, click **Neu verbinden**.
6. Garmin Edge in parallel: pair the Edge to the KICKR as a **power source only**, then repeat step 2.
   Expected: Swizt still controls the trainer. If the Edge offers "trainer control", leave it off.
7. Remembered devices (optional): enable `chrome://flags/#enable-web-bluetooth-new-permissions-backend`,
   restart Chrome, pair the KICKR once, then reload the page. Expected: it reconnects without the chooser.

## 3. Heart-rate strap

1. **Geräte → Herzfrequenz → Koppeln**, pick the strap. Expected: **Verbunden**, battery % (if the strap reports
   it), and the HR number updates every second.

## 4. ERG workout on the KICKR CORE

1. Pair the KICKR (§2). **Workouts → Sweet Spot 3×12' → Fahren**, view "Workout-Ansicht", **Losfahren**.
2. Expected: the badge shows **ERG · <target> W**; the power settles at the target; at each interval change
   the target changes within ~1–2 s and a lap is added.
3. Shift buttons / ←→ and ↑↓ change the target by ±5 W; **+1 %/−1 %** scales all targets.
4. Low-cadence protection: drop below 50 rpm for > 3 s → badge **Kadenz tief – ERG reduziert**, resistance
   eases to ~50 %. Pedal > 70 rpm → target returns over ~10 s.
5. **ERG aus**: the trainer switches to virtual shifting; the target stays visible.
6. Stop after a few minutes (Esc → Fahrt beenden) and check the summary + `.fit herunterladen`. Import the FIT
   into e.g. GoldenCheetah or fitfiletools.com to confirm it opens; laps should match the intervals.

## 5. Ramp test (optional, it hurts)

1. **Fahren → Rampentest**, Workout-Ansicht. After the warm-up, 1-min steps +20 W.
2. Stop pedalling hard (cadence < 50 rpm for 5 s) at exhaustion → "Workout beendet (Kadenz < 50 rpm)".
3. Finish → the summary shows **Neue FTP: … W** = 0.75 × best 1-min power. Accept or ignore.

## 6. SIM mode on the demo route + frame rate on the Intel Mac

1. **Einstellungen**: trainer difficulty 50 %, quality **Tief**. **Fahren → Demo-Rundkurs Emmental**, mode **SIM**.
2. Expected: on the 2 km climb (orange in the profile) the resistance rises noticeably; downhill it gets light.
   The grade in the HUD vs. what you feel should be roughly "half" (difficulty 50 %).
3. Set difficulty to 100 % and 0 % (Einstellungen) and repeat a short climb: 0 % should feel flat.
4. FPS: the badge at the top right shows e.g. `60 fps · low`. Run fullscreen at 1080p for 10 min.
   Expected ≥ 55 fps on "low". Try "Mittel"/"Hoch": if it drops below 45 fps for 5 s Swizt switches down
   automatically (badge changes).
5. Import one of your own Swiss GPX files under **Routen**. Expected: progress through all six steps, source
   "swisstopo", climbs listed; the swisstopo map shows the route. Ride it for a few minutes.

_Further sections are added phase by phase._
