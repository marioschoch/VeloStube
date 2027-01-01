# Hardware tests — checklist for Mario

Everything in VeloStube was built and tested against the simulator only. These steps verify it on real devices.
Run them in order; each step says what to look for and what to send back (usually a JSON export from
`/debug/ble`, which you can paste into `docs/PROTOCOLS.md` §10).

## 0. Preparation

1. Update the KICKR CORE firmware with the Wahoo app (FTMS support depends on firmware). Close the Wahoo app
   and Zwift afterwards so they don't hold the BLE connection. Charge the Zwift Click.
2. Use **desktop Chrome** on the Intel Mac. Start VeloStube with `pnpm dev` and open `http://localhost:5173`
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
4. Cadence fallback: if the cadence number stays at 0 while pedalling, note it — VeloStube switches to the Cycling
   Power crank data after 3 s; the cadence should appear after that.
5. Reconnect: while connected in ERG 200 W, unplug the KICKR for ~5 s and plug it back in.
   Expected: badge **Verbindung verloren – verbinde neu … (n)**, then **Verbunden** again within ~20 s, and ERG
   200 W is active again without touching anything. If it stays disconnected, click **Neu verbinden**.
6. Garmin Edge in parallel: pair the Edge to the KICKR as a **power source only**, then repeat step 2.
   Expected: VeloStube still controls the trainer. If the Edge offers "trainer control", leave it off.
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

## 6. SIM mode on the Chasseral + frame rate on the Intel Mac

1. **Einstellungen**: trainer difficulty 50 %, quality **Tief**. **Fahren → Nods – Chasseral – Nods**, mode **SIM**.
2. Expected: on the climb (orange in the profile) the resistance rises noticeably; downhill it gets light.
   The grade in the HUD vs. what you feel should be roughly "half" (difficulty 50 %).
   For the frame rate also ride a few minutes of **Rund um den Zugersee** (detailed terrain with buildings: the
   heaviest scene) through Zug.
3. Set difficulty to 100 % and 0 % (Einstellungen) and repeat a short climb: 0 % should feel flat.
4. FPS: the badge at the top right shows e.g. `60 fps · low`. Run fullscreen at 1080p for 10 min.
   Expected ≥ 55 fps on "low". Try "Mittel"/"Hoch": if it drops below 45 fps for 5 s VeloStube switches down
   automatically (badge changes).
5. Import one of your own Swiss GPX files under **Routen**. Expected: progress through all six steps, source
   "swisstopo", climbs listed; the swisstopo map shows the route. Ride it for a few minutes.

## 7. Virtual shifting on the KICKR CORE + Zwift Cog

1. **Einstellungen**: Kettenblatt = your chainring, Ritzel = **14** (Zwift Cog), Radumfang 2.105 m (or your tyre),
   VS-Strategie **A**, **VS-Debug-Overlay anzeigen** on, Trainer-Schwierigkeit 50 %.
2. Connect the Zwift Click first (§8.1): without it **Virtuelles Schalten** cannot be chosen.
   **Fahren → Rund um den Zugersee**, mode **Virtuelles Schalten**. The gear (big number, right) starts at the gear
   closest to your physical ratio.
3. On the flat at ~90 rpm press **→** a few times, then **←**. Expected: each shift is felt within ~0.5 s;
   higher gears = heavier at the same cadence. Holding a key repeats after 0.4 s.
4. Ride 3–5 min with some shifting over the small rises along the lake. Watch the overlay: **g_road → g_felt**
   shows the momentum feel (short dips and rises are smoothed, descents count half), so a ±2 % road should no
   longer swing the pedal force at once. **P** should approach **P_req** (within ~5 %), and **m_tr ≈ … kg** should
   settle. Write the settled m_tr value into `docs/PROTOCOLS.md` §10 —
   it tells us how the KICKR models grade internally.
5. Repeat a few minutes with strategy **B** (cadence-driven ERG) and note which feels more natural
   (B ignores the trainer's sim model; A usually feels more like a real road on spin-ups).
6. Finish, download the `.fit`: records contain developer fields `virtual_gear`, `vs_grade_sent`,
   `vs_power_required` for tuning (open in GoldenCheetah).

## 8. Zwift Click — pairing, and sniffing if it doesn't work

### 8.1 Try the built-in module

1. **Einstellungen → Experimentell**: leave "verschlüsselter Handshake" off first.
2. **Geräte → Schaltung und Controller → Koppeln**. Press a Click button so it wakes up and advertises; pick it in the chooser
   (shown as "Zwift Click").
3. Expected: **Verbunden · CLICK V1 (UNVERSCHLÜSSELT)**. Press + and −: "Zuletzt: click.plus/click.minus"
   appears under _Tastenbelegung_. Defaults: + → Hochschalten, − → Runterschalten.
4. Start a VS ride: the Click buttons shift; holding repeats.
5. If no button events arrive: disconnect, tick **verschlüsselten Handshake verwenden**, pair again.
   Expected badge: **… (VERSCHLÜSSELT)**.
6. Open **Protokoll** in the Click card and copy the lines (they contain the handshake bytes) into
   `docs/PROTOCOLS.md` §10 either way.

### 8.2 Sniff with the BLE debug page (if 8.1 fails)

1. Devices page: disconnect the Click (so the app doesn't hold it). Go to `/debug/ble`.
2. Optional: enable `chrome://flags/#enable-experimental-web-platform-features` (needed for advertisements).
3. **Gerät wählen** → pick the Click. If the flag is on, click **Advertisements beobachten** and press a Click
   button: note the line `mfr 0x094a: XX …`. First byte **09 = Click v1**, **0a/0b = Click V2**.
4. Check the services table. Expected: `00000001-19ca-4651-86e5-fa29dcdd09d1` with `…0002` (notify),
   `…0003` (write / writeNR), `…0004` (indicate/read). If you only see `0xfc82` or no Zwift service at all, it's a
   locked Click V2 / Ride V2 (see 8.3).
5. **Abonnieren** on `…0002` and on `…0004`.
6. On `…0003` type `52 69 64 65 4f 6e` (ASCII "RideOn") and click **Schreiben (NR)** (or **Schreiben**).
   Expected on `…0004`: `52 69 64 65 4f 6e 01 03` (v1) or `… 02 03` (V2).
7. Press **+** and release, then **−** and release. Expected on `…0002`:
   `37 08 00 10 01` (+ pressed), `37 08 01 10 01` (released), `37 08 01 10 00` (− pressed).
   Other lines starting `15 …` (idle) or `19 08 xx` (battery xx %) are normal.
8. If `…0004` answers `ff 05 00 ea 05` or `ff 05 00 fa 05`: the device is **locked to Zwift** (Click V2).
   A web app cannot unlock it — keep using the keyboard.
9. If step 6 gets no answer but step 7 shows longer random-looking bytes starting with a 4-byte counter
   (`00 00 00 00 …`, `01 00 00 00 …`): the firmware wants the **encrypted** handshake → use 8.1 step 5.
10. **Log als JSON exportieren** and send me the file / paste into `docs/PROTOCOLS.md` §10. That's all I need to
    finish the module if something differs from the references.

### 8.3 Known limitation

Click V2 and Ride V2 (firmware ≥ 1.3) are locked to the Zwift app (BikeControl documents a 24-h unlock through
Zwift). VeloStube cannot do that; keyboard shifting (←/→) always works.

## 9. Strava (needs your Strava API app, see README → Strava)

1. Put `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `SESSION_SECRET`, `TOKEN_ENC_KEY`, `STRAVA_VERIFY_TOKEN` into
   `worker/.dev.vars` (template: `worker/.dev.vars.example`). In the Strava app settings set the
   _Authorization Callback Domain_ to `localhost`. Restart `pnpm dev`.
2. **Einstellungen → Connect with Strava** → authorize (keep "Upload your activities" ticked).
   Expected: back on Einstellungen, "Angemeldet als Mario M. · Strava verbunden".
3. Ride 2–3 minutes (simulator is fine: `?sim=1`), finish. On the summary page the Strava card asks
   (policy "Fragen"). Click **Zu Strava hochladen** → "Lädt zu Strava hoch …" → **View on Strava** link.
   Open it: the activity is marked as indoor/virtual ride with power. Delete it on Strava afterwards if you like.
4. Duplicates: if your Edge also uploads via Garmin Connect, keep the policy on **Fragen** and only upload rides
   you did _not_ record on the Edge.
5. Sync: open VeloStube in a second Chrome profile, log in with the same Strava account, press **Jetzt
   synchronisieren**. Expected: workouts, plans, routes and rides appear; a ride's summary loads (charts come from
   the FIT in R2).

## 10. Group ride (with a friend, after Strava login works)

1. Both log in with Strava (Einstellungen). Each pairs their own trainer (Tacx friends: see §11).
2. Mario: **Gruppenfahrt → Route wählen → Raum erstellen**, send the invite link (`/join/XXXXXX`).
3. Friend opens the link. Both appear in the lobby; tick **Bereit**. Mario: **Countdown starten** → both rides
   start after 10 s at the start arch.
4. Expected: the other rider is visible (avatar, minimap dot, rider list with ± seconds). Ride 1–2 m behind
   the other: the badge **Windschatten ~30 %** appears and riding feels easier at the same power.
5. Reload the friend's tab mid-ride: they reappear at their last position (crash recovery offers to resume).

## 11. Tacx trainers (friends) — FTMS or FE-C over BLE

Current Tacx models (Neo 2T, Flux S with recent firmware) speak **FTMS** and behave like §2. Older ones (Neo 1,
Flux, Vortex, Bushido Smart) only offer **FE-C over BLE**. VeloStube picks FTMS first, then FE-C (SPEC §4.1).
Update the firmware with the Tacx/Garmin app first, then close it.

1. **Debug page**: `/debug/ble` → **Gerät wählen** → the Tacx. Note which services are listed:
   `0x1826 Fitness Machine` (→ FTMS, run §1 with the Tacx instead) and/or `6e40fec1-… Tacx FE-C`.
   If only FE-C is there, continue:
2. **Abonnieren** on `6e40fec2-… FE-C notify (trainer→app)` and pedal. Expected: lines starting with
   `a4 09 4e 05 19 …` (page 25: cadence, power) and `a4 09 4e 05 10 …` (page 16: speed) several times per second.
3. Write to `6e40fec3-… FE-C write (app→trainer)`:
   - `a4 09 4f 05 37 4c 1d ff 4f 0b 43 00 79` — user config 75 kg rider, 9 kg bike, 0.67 m wheel (page 55).
   - `a4 09 4f 05 31 ff ff ff ff ff 58 02 73` — **ERG 150 W** (page 49). Expected: holds ~150 W while you pedal.
   - `a4 09 4f 05 33 ff ff ff ff 14 50 50 c0` — **5 % grade**, crr 0.004 (page 51). Expected: noticeably heavier.
   - `a4 09 4f 05 33 ff ff ff ff 20 4e 50 ea` — back to **0 %**.
     Note whether a line `a4 09 4e 05 47 …` (page 71, command status) follows each write — VeloStube works either way,
     it only paces writes faster when it does.
4. **Geräte** page → Smart-Trainer **Koppeln** → the Tacx. Expected: `… · FE-C`. Repeat §2 steps 2, 3 and 5
   (ERG, SIM, reconnect). Settings → rider/bike weight are sent to the trainer automatically (page 55).
5. If the trainer ignores all writes: VeloStube fills reserved bytes with `0xFF` (ANT+ profile), Auuki uses `0x00`.
   Retry step 3 with `00` instead of `ff` in bytes 5–9 (fix the checksum: XOR of all previous bytes — or ask
   Claude to regenerate the frames) and report which variant works (PROTOCOLS.md §2, decision D10).
6. Export the log (**Log als JSON exportieren**) and add it to `docs/PROTOCOLS.md` §10.

## 12. Deployed app (after `pnpm cf:setup`, README §4)

1. Open the printed `https://….pages.dev` URL in Chrome. Expected: Start page, no errors in the console.
2. **Geräte** → pair the KICKR via HTTPS (same as §2 step 1). Expected: works like on localhost.
3. **Einstellungen → Mit Strava verbinden**. Expected: Strava consent page, then back on Einstellungen,
   logged in. If Strava says _redirect_uri invalid_: fix the _Authorization Callback Domain_ (README §4.6).
4. Ride 2 min (or `?sim=1`), upload to Strava from the summary page, check the activity, delete it.
5. **Gruppenfahrt** with a friend (§10) on the deployed URL. Expected: lobby, countdown, both riders visible.
6. Deauthorize VeloStube on strava.com (_Settings → My Apps → Revoke Access_). Expected: after a reload, Einstellungen
   shows **Strava getrennt** (the webhook deleted the tokens). `pnpm wrangler tail velostube-api` shows the
   webhook `POST`.

## 13. iPhone and iPad

1. In Safari, without any extension, open **Geräte**. Expected: the steps for beacio and Bluefy, pairing disabled.
2. Follow the beacio steps, reload. Expected: the help is gone, **Koppeln** works. If an error mentions
   "Enable Web Bluetooth": page menu → beacio → Enable Web Bluetooth, pair again.
3. Pair the KICKR, ride 5 min with **Virtuelles Schalten**. Shift with + and −, hold +, pause, open the menu, turn the
   device. Expected: nothing overlaps, the screen stays on, the trainer follows.
4. Note the fps value at the top right on each device and the model.
5. Lock the screen for 20 s, unlock. Expected: the ride goes on, the trainer reconnects by itself.
6. The same once in Bluefy.

## 14. Other trainers, sensors and controllers

For each device that a friend has, one line in `docs/PROTOCOLS.md` §10: model, firmware, what worked.

1. Pair it. The card says how it is controlled. Doesn't it appear? **Alle Geräte zeigen**.
2. Press **ERG 150 W setzen** and ride. Expected: 150 W ± 10 within 20 s (a spin bike with levels: ± 10 %).
3. Ride a hill with SIM, then with virtual gears. Expected: clearly harder uphill.
4. Wrong brake? Try **Einstellungen → Steuerung des Trainers** and note which choice helped.
5. Open **Protokoll** on the card and copy it if anything failed, always for a trainer marked as not yet checked.
6. Controllers: press every button once, check the names under **Tastenbelegung**.
