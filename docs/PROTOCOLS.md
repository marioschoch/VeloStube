# Protocols — verified byte formats

This file records every byte-level detail VeloStube relies on, **where it was verified**, and (once Mario runs
`docs/HARDWARE_TESTS.md`) **what real devices actually returned**.

Reference code was read as documentation only. No code was copied; VeloStube's implementation is original.
References were read on 2026-11-02 (shallow clones of the default branches):

| Ref                                                                                                                | Licence                  | Used for                                                     |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------ | ------------------------------------------------------------ |
| `dvmarinoff/Auuki` (`src/ble/ftms`, `src/ble/fec`, `src/ant/fec.js`, `src/ble/wcps`, `src/ble/cps`, `src/ble/hrs`) | AGPL-3.0                 | FTMS, FE-C, Wahoo legacy, CPS, HR cross-check                |
| `ajchellew/zwiftplay` (`README.md`, `Windows/ConsoleApp/Zap/*`)                                                    | none stated              | Zwift "RideOn" handshake, ECDH/HKDF/AES-CCM                  |
| `OpenBikeControl/bikecontrol` (was `jonasbark/swiftcontrol`; `lib/bluetooth/devices/zwift/*`)                      | GPL-3.0 → non-commercial | Plain (unencrypted) Click mode, message types, Click v2 lock |
| `pymmog/virtual-cog` (`VirtualCog/Devices/Click/*`, `Shared/zwift.proto`)                                          | Unlicense                | Click handshake variants, protobuf field numbers             |
| Bluetooth SIG FTMS 1.0 / CPS 1.1 / HRS 1.0 field tables (as reproduced in the above + our fixtures)                | —                        | Field order, units                                           |
| `docs.geo.admin.ch` + live API probes                                                                              | —                        | swisstopo profile + WMTS                                     |
| `developers.strava.com`                                                                                            | —                        | Uploads, webhooks                                            |
| `geodesy.geo.admin.ch/reframe` (official)                                                                          | —                        | LV95 reference points for tests                              |

Legend: ✅ verified against ≥2 independent sources · 🟡 one source only · 🔬 needs real-device confirmation.

---

## 1. FTMS — Fitness Machine Service `0x1826`

| Characteristic                | UUID     | Props            |
| ----------------------------- | -------- | ---------------- |
| Fitness Machine Feature       | `0x2ACC` | read             |
| Indoor Bike Data              | `0x2AD2` | notify           |
| Supported Power Range         | `0x2AD8` | read             |
| Fitness Machine Control Point | `0x2AD9` | write + indicate |
| Fitness Machine Status        | `0x2ADA` | notify           |

### 1.1 Indoor Bike Data (`0x2AD2`) ✅

All little-endian. `uint16 flags`, then fields in this order, each present if its flag says so:

| Bit | Field                                                       | Type                    | Unit / resolution |
| --- | ----------------------------------------------------------- | ----------------------- | ----------------- |
| 0   | **More Data — inverted**: `0` ⇒ Instantaneous Speed present | uint16                  | 0.01 km/h         |
| 1   | Average Speed                                               | uint16                  | 0.01 km/h         |
| 2   | Instantaneous Cadence                                       | uint16                  | 0.5 rpm           |
| 3   | Average Cadence                                             | uint16                  | 0.5 rpm           |
| 4   | Total Distance                                              | uint24                  | 1 m               |
| 5   | Resistance Level                                            | sint16                  | unitless          |
| 6   | Instantaneous Power                                         | sint16                  | 1 W               |
| 7   | Average Power                                               | sint16                  | 1 W               |
| 8   | Expended Energy: total / per hour / per minute              | uint16 + uint16 + uint8 | kcal              |
| 9   | Heart Rate                                                  | uint8                   | bpm               |
| 10  | Metabolic Equivalent                                        | uint8                   | 0.1               |
| 11  | Elapsed Time                                                | uint16                  | s                 |
| 12  | Remaining Time                                              | uint16                  | s                 |

Notes: Auuki decodes power as uint16; the SIG table says sint16 — we use **sint16** and clamp negatives to 0.
Some trainers split data across multiple notifications using "More Data" (bit0 = 1 ⇒ no speed in this packet);
our parser merges partial packets into the last known state.

### 1.2 Fitness Machine Feature (`0x2ACC`) ✅

Two uint32: Fitness Machine Features, Target Setting Features.
Target setting bits we use: **bit 3 = Power Target Setting**, **bit 13 = Indoor Bike Simulation Parameters**,
bit 2 = resistance, bit 14 = wheel circumference, bit 15 = spin down.

### 1.3 Supported Power Range (`0x2AD8`) 🟡

`sint16 min W, sint16 max W, uint16 increment W`. (Auuki reads uint16; values are positive in practice.)

### 1.4 Control Point (`0x2AD9`) ✅

| Op     | Name                                  | Parameters                                                                                       |
| ------ | ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `0x00` | Request Control                       | — (must be sent first)                                                                           |
| `0x01` | Reset                                 | —                                                                                                |
| `0x04` | Set Target Resistance Level           | sint16 (0.1) — not used                                                                          |
| `0x05` | Set Target Power                      | **sint16 W**                                                                                     |
| `0x07` | Start / Resume                        | —                                                                                                |
| `0x08` | Stop / Pause                          | uint8 (1 = stop, 2 = pause)                                                                      |
| `0x11` | Set Indoor Bike Simulation Parameters | wind **sint16 0.001 m/s**, grade **sint16 0.01 %**, crr **uint8 0.0001**, cw **uint8 0.01 kg/m** |
| `0x80` | Response                              | `0x80, requestOpcode, result`                                                                    |

Result codes ✅: `0x01` success, `0x02` op code not supported, `0x03` invalid parameter, `0x04` operation failed,
`0x05` **control not permitted** → we re-send Request Control and retry once.

Worked example (fixture in `app/test/ftms.test.ts`): grade 4.5 %, wind 0, crr 0.004, cw 0.51 →
`11 00 00 c2 01 28 33`.

### 1.5 Fitness Machine Status (`0x2ADA`) ✅

First byte op code: `0x01` reset, `0x02` stopped/paused by user, `0x04` started/resumed, `0x08` target power
changed (sint16 W follows), `0x12` sim parameters changed, `0xFF` **control permission lost** (→ re-request control).

---

## 2. Tacx FE-C over BLE ✅

Service `6e40fec1-b5a3-f393-e0a9-e50e24dcca9e`.

- **`6e40fec2-…` = notify (trainer → app)** — Auuki subscribes on `fec2` and decodes incoming pages there.
- **`6e40fec3-…` = write (app → trainer)** — Auuki writes encoded pages to `fec3`.

So, from the trainer's perspective, `fec2` is its TX and `fec3` its RX (Nordic-UART naming).

Frame (13 bytes): `A4 09 4F 05 <8-byte page> <checksum>` — sync `0xA4`, length `0x09` (msg id + channel + 8 payload),
msg id `0x4F` acknowledged (we send) / `0x4E` broadcast (trainer sends), channel `0x05`,
checksum = XOR of all preceding 12 bytes. Incoming frames are parsed generically (any length / id).

| Page                       | Dir | Layout (payload bytes 0–7)                                                                                                                                                                                              |
| -------------------------- | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 16 `0x10` General FE       | in  | 1 equipment type, 2 elapsed time (0.25 s, rollover 64 s), 3 distance (m, rollover 256), 4–5 speed uint16 **0.001 m/s**, 6 HR (0xFF invalid), 7 capabilities (lo nibble) / FE state (hi nibble)                          |
| 25 `0x19` Trainer data     | in  | 1 event count, 2 cadence rpm (0xFF invalid), 3–4 accumulated power (W, rollover 65536), 5 inst power LSB, 6 lo nibble = inst power bits 8–11 (0xFFF invalid) / hi nibble trainer status, 7 flags / FE state             |
| 49 `0x31` Target power     | out | 1–5 reserved `0xFF`, 6–7 uint16 **0.25 W**                                                                                                                                                                              |
| 50 `0x32` Wind resistance  | out | 1–4 `0xFF`, 5 wind resistance coeff 0.01 kg/m, 6 wind speed km/h **+127 offset**, 7 drafting factor 0.01                                                                                                                |
| 51 `0x33` Track resistance | out | 1–4 `0xFF`, 5–6 uint16 grade **0.01 % with −200 % offset** (0 % = 20000 = `0x4E20`), 7 crr **5×10⁻⁵**                                                                                                                   |
| 55 `0x37` User config      | out | 1–2 user weight 0.01 kg, 3 `0xFF`, 4 lo nibble wheel diameter offset (0xF invalid) / hi nibble bike weight LSN, 5 bike weight MSB (12 bit total, 0.05 kg), 6 wheel diameter 0.01 m, 7 gear ratio 0.03 (0 = invalid)     |
| 71 `0x47` Command status   | in  | 1 last received command page, 2 sequence no., 3 status, 4–7 data (layout ✅ Auuki `DataPage71`). Status 0 pass, 1 fail, 2 not supported, 3 rejected, 4 pending, 0xFF uninitialized 🟡 (ANT+ common pages; not in Auuki) |

Auuki leaves reserved bytes `0x00`; the ANT FE-C profile specifies `0xFF` for reserved — we send `0xFF`. 🔬 confirm
with a Tacx that `0xFF` is accepted (it is in the ANT+ profile).

How VeloStube uses it (P8):

- Page 55 (user config) goes out first on every (re)connect, with rider/bike weight from Einstellungen; a change of
  the weights while connected is sent immediately. Page 50 (wind/cw) is sent only when cw changes; page 51 at most
  4 Hz, page 49 at most 2 Hz (SPEC §4.1).
- Page 71 releases the write queue early (status 0 or 0xFF counts as accepted). Trainers that never send page 71 are
  handled by a 400 ms response timeout — both paths are covered by tests against the simulator.
- Frames with a wrong checksum are ignored by the parser's caller (the simulator drops them like a trainer would).
- Exact test frames for the real trainer (ERG 150 W, 5 % / 0 % grade, user config): HARDWARE_TESTS §11 — computed
  independently from the tables above and identical to our encoder's output.
- The simulated Tacx (`?sim=1&simTrainer=fec`) uses rider + bike weight from page 55 as its model mass, like Tacx.

---

## 3. Wahoo legacy trainer characteristic ✅ (Auuki + GoldenCheetah conventions)

Characteristic `a026e005-0a7d-4ab3-97fa-f1500f9feb8b` inside the Cycling Power service `0x1818` (write + indicate).
Power/cadence still come from Cycling Power Measurement `0x2A63`.

| Op     | Name                | Payload                                                                       |
| ------ | ------------------- | ----------------------------------------------------------------------------- |
| `0x20` | Unlock              | `EE FC` (send first)                                                          |
| `0x41` | Standard mode       | —                                                                             |
| `0x42` | ERG target          | uint16 W                                                                      |
| `0x43` | Sim mode init       | uint16 weight 0.01 kg, uint16 crr ×10000, uint16 wind-resistance ×1000 (kg/m) |
| `0x46` | Sim grade           | uint16 `(grade_fraction + 1) × 32768` (0 % = `0x8000`)                        |
| `0x47` | Wind speed          | uint16 `(m/s + 32.768) × 1000`                                                |
| `0x48` | Wheel circumference | uint16 0.1 mm                                                                 |

Response (indicate): `01 <op> …` = success (`0x01` status first). Observed (per Auuki comments):
`01 43 01 00` for sim init, `01 46 01 00 00 80` for grade.

---

## 4. Cycling Power Measurement (`0x1818` / `0x2A63`) ✅

`uint16 flags`, `sint16 instantaneous power`, then by flag:
bit0 pedal power balance uint8 (0.5 %) · bit2 accumulated torque uint16 (1/32 Nm) ·
bit4 wheel revs uint32 + last wheel event uint16 (1/2048 s) ·
**bit5 crank revs uint16 + last crank event uint16 (1/1024 s)** ·
bit6 extreme force sint16×2 · bit7 extreme torque sint16×2 · bit8 extreme angles 3 bytes ·
bit9 top dead spot uint16 · bit10 bottom dead spot uint16 · bit11 accumulated energy uint16 (kJ).
Bits 1, 3, 12 are flags without a field.

Cadence = Δrevs / Δtime × 60 with uint16 wraparound on both counters; if no new crank event for 3 s,
cadence decays to 0 (SPEC §4.5).

**Cycling Speed and Cadence** (`0x1816` / `0x2A5B`): `uint8 flags`, bit0 wheel revs uint32 + last event uint16, bit1
crank revs uint16 + last event uint16. Both times in **1/1024 s** (the wheel time in Cycling Power is 1/2048 s).

## 5. Heart Rate Measurement (`0x180D` / `0x2A37`) ✅

`uint8 flags`; bit0 = 0 ⇒ HR uint8, 1 ⇒ uint16. bit3 energy expended uint16 follows; bit4 RR intervals (uint16,
1/1024 s) follow. Golden vector `06 8E` ⇒ 142 bpm (virtual-cog fixture).

---

## 6. Zwift Click (and Play/Ride) 🔬

Service `00000001-19ca-4651-86e5-fa29dcdd09d1` ✅ (all four references):

| Char    | Props                          | Name                                      |
| ------- | ------------------------------ | ----------------------------------------- |
| `…0002` | notify                         | ASYNC (button notifications)              |
| `…0003` | write / write-without-response | SYNC_RX (app → device)                    |
| `…0004` | indicate / read                | SYNC_TX (device → app, handshake replies) |
| `…0006` | indicate / read / write        | unknown (Play only per zwiftplay)         |

Newer Zwift Ride / Click V2 firmware may expose service `0xFC82` instead (BikeControl) — we look for both.

Advertising: manufacturer data company id `0x094A` (Zwift, Inc. = 2378); first byte = device type:
`0x09` Click (v1 "BC1"), `0x0A`/`0x0B` Click V2 right/left, `0x02`/`0x03` Play right/left, `0x07`/`0x08` Ride.

### 6.1 Handshake — plain mode (default) 🟡 BikeControl

1. Subscribe to `…0002` (notify) and `…0004` (indicate).
2. Write ASCII `RideOn` (`52 69 64 65 4F 6E`, 6 bytes, no key) to `…0003`.
   Service `0xFC82` (Ride, Click V2) 🟡: `RideOn` + `02 03`.
3. Device replies on `…0004` with `RideOn` + 2 header bytes: `01 03` Click v1, `01 04` Play, `02 03` Click V2.
4. From then on, messages are **unencrypted**: `type byte + protobuf`.

### 6.2 Handshake — encrypted mode (legacy, behind a second flag) ✅ zwiftplay + virtual-cog

1. Generate ECDH P-256 key pair; public key raw uncompressed **without** the `0x04` prefix (64 bytes).
2. Write `RideOn` + `01 02` + 64-byte public key to `…0003`. (zwiftplay notes `00 09` "doesn't matter"; the
   captured Zwift app sends `01 02`.)
3. Device replies `RideOn` + `01 03` + its 64-byte public key.
4. Shared secret = ECDH X coordinate (32 bytes).
   HKDF-SHA256(ikm = secret, **salt = devicePub(64) ‖ appPub(64)**, info = empty, L = 36).
   Key = first 32 bytes (AES-256); nonce prefix = last 4 bytes.
5. Every encrypted packet: `counter(4 bytes, as sent, LE) ‖ ciphertext ‖ MIC(4 bytes)`.
   Nonce (8 bytes) = noncePrefix(4) ‖ counter bytes(4). AES-CCM, tag length 4, no AAD.

WebCrypto has no AES-CCM; we use `@noble/ciphers` (audited) AES block primitive and compose CCM per
NIST SP 800-38C. Our CCM is tested against NIST SP 800-38C Appendix C examples **and** against Node/OpenSSL's
native `aes-256-ccm` with random vectors (`app/test/ccm.test.ts`).

### 6.3 Messages (after handshake) ✅

| Type   | Meaning                              | Payload                                                                                                                                                                                                                                                                   |
| ------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0x37` | Click button state                   | protobuf: field 1 = plus, field 2 = minus, enum **0 = pressed (ON), 1 = released (OFF)**                                                                                                                                                                                  |
| `0x07` | Play button state                    | protobuf fields 1–7 (pad, Y, Z, A, B, shift, on) same enum; 8/9 analog sint32                                                                                                                                                                                             |
| `0x23` | Ride / Click V2 state                | protobuf field 1 = uint32 button bitmap, **cleared bit = pressed**; masks: L 0x1, Up 0x2, R 0x4, Down 0x8, A 0x10, B 0x20, Y 0x40, Z 0x80, ShiftUpL 0x100, ShiftDnL 0x200, PowerUpL 0x400, OnOffL 0x800, ShiftUpR 0x1000, ShiftDnR 0x2000, PowerUpR 0x4000, OnOffR 0x8000 |
| `0x15` | idle / keep-alive                    | ignore                                                                                                                                                                                                                                                                    |
| `0x19` | battery                              | protobuf field 1 = percent (BikeControl reads `msg[1]`)                                                                                                                                                                                                                   |
| `0xFE` | "disconnect" (another app took over) | —                                                                                                                                                                                                                                                                         |

Idle Click v1 frame: `37 08 01 10 01`; plus pressed: `37 08 00 10 01`.

### 6.4 Click V2 caveat 🔬

BikeControl documents that Click V2 (types `0x0A`/`0x0B`) and Ride V2 (fw ≥ 1.3) are **locked to Zwift**:
the custom service is hidden or the device answers `ff 05 00 ea 05` / `ff 05 00 fa 05` until unlocked through
the Zwift app (24 h window). A web app cannot do that unlock. VeloStube detects these and tells the user;
keyboard shifting remains fully functional.

---

### 6.5 How VeloStube drives the trainer in virtual shifting

Strategy A sends FTMS `0x11` with **wind 0, crr 0.004, cw 0** and a solved grade. The trainer's internal model is
learned online as `F = a·sin γ + b + c·v²` from (P/v_phys, sin γ, v_phys²). On the KICKR the settled `a/g` (≈ its
internal mass) is the number to record in §10.

## 7. swisstopo

### 7.1 Profile service ✅ (docs + live probes on 2026-11-02)

- `GET|POST https://api3.geo.admin.ch/rest/services/profile.json`
- Params: `geom` (GeoJSON LineString; **max ~5000 coordinates**), `sr=2056`, `nb_points` (default 200),
  `distinct_points=true` (input vertices guaranteed in the output), `offset` (smoothing; we do our own).
- POST: body = the GeoJSON geometry, `Content-Type: application/json`, other params in the query string.
- Response: `[{dist, alts: {COMB, DTM2, DTM25}, easting, northing}, …]`. HTTP status **203** observed (still OK).
- **CORS: `Access-Control-Allow-Origin: *`** for GET/POST/OPTIONS (probed from `Origin: http://localhost:5173`),
  so the browser can call it directly. The Worker proxy `/api/elevation` exists as a fallback.
- We chunk to ≤ 2000 points per request (well under the limit) and cache by route hash.

### 7.2 WMTS ✅

`https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg`
(200, `image/jpeg`, CORS `*`). Attribution "© swisstopo". Free use under FSDI fair-use terms, no registration.

### 7.3 LV95 ✅

proj4 EPSG:2056 = `+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000
+y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs` (~1 m accuracy).
Test fixtures come from swisstopo REFRAME (`geodesy.geo.admin.ch/reframe/wgs84tolv95`):

| WGS84 lon, lat          | LV95 E, N                |
| ----------------------- | ------------------------ |
| 8.72994167, 46.04413056 | 2699957.018, 1099999.328 |
| 7.43958333, 46.95240556 | 2600072.389, 1200147.056 |
| 8.54226, 47.37174       | 2683354.250, 1247352.580 |
| 7.65, 46.0              | 2616374.321, 1094293.261 |

---

## 8. Strava ✅ (developers.strava.com)

- OAuth: `https://www.strava.com/oauth/authorize?client_id&redirect_uri&response_type=code&approval_prompt=auto&scope=activity:write,read`;
  token: `POST https://www.strava.com/oauth/token` (`grant_type=authorization_code|refresh_token`).
- Upload: `POST /api/v3/uploads` multipart (`file`, `data_type=fit`, `name`, `description`, `trainer=1`,
  `external_id`). Poll `GET /api/v3/uploads/{id}` until `activity_id` or `error`.
- Photos 🟡 (undocumented; source: stravalib `ActivityUploader.upload_photo`): for apps that Strava has enabled (Zwift,
  Peloton, Rouvy …) the upload status also has `photo_metadata`, a list of
  `{uri, method: "PUT", header: {"Content-Type": "image/jpeg"}, max_size}`. Once the activity is processed, each
  picture is PUT to one `uri` (pre-signed, no token). Other apps do not get the field; there is no public way to enable
  it, ask developers@strava.com.
- Webhook validation: `GET callback?hub.mode=subscribe&hub.challenge=…&hub.verify_token=…` →
  `200 {"hub.challenge": "…"}` **within 2 s**. Events: `POST` with `object_type, object_id, aspect_type, updates,
owner_id, subscription_id, event_time`; deauthorization has `updates.authorized = "false"`; must be ACKed
  with 200 within 2 s. Subscription: `POST /api/v3/push_subscriptions` (form data: client_id, client_secret,
  callback_url, verify_token).

## 9a. .zwo workout files 🟡 (community reference `h4l/zwift-workout-file-reference`)

Root `workout_file` → `name`, `description`, `tags/tag@name`, `workout`. Supported children:
`Warmup`/`Cooldown`/`Ramp` (`Duration`, **`PowerLow` = start, `PowerHigh` = end** — the reference's Cooldown
example goes 1.0 → 0.25), `SteadyState` (`Duration`, `Power`, `Cadence`), `IntervalsT` (`Repeat`,
`OnDuration`, `OffDuration`, `OnPower`, `OffPower`, `Cadence`, `CadenceResting`), `FreeRide`/`Freeride`
(`Duration`). Powers are FTP fractions; values ≥ 5 are treated as watts (files with `ftpOverride`).
Everything else (`MaxEffort`, `SolidState`, `textevent`, …) is ignored and listed in a warning.

## 9. FIT

Encoded with `@garmin/fitsdk` Encoder. `file_id.manufacturer = development (255)` — **never Garmin**.
Round-trip verified with the SDK Decoder in `app/test/fit.test.ts`.

---

## 10. Real-device observations

_Empty until the hardware tests are run. Paste JSON exports from `/debug/ble` here (KICKR CORE service list,
first Indoor Bike Data packets, control point responses, Click handshake bytes)._

## 11. Older brand protocols 🟡

From protocol descriptions in `qdomyos-zwift` and `incyclist-devices` (read as documentation, own code). **None is
confirmed on hardware.** These trainers don't confirm commands. Power and cadence come from the standard services
unless noted.

| Brand                                 | Service / control char      | Commands                                                                                                                                                         |
| ------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Elite (before FTMS)                   | `347b0001…` / `347b0010`    | `00` watts u16 LE · `01` level 0–200 · `02` slope: (grade + 200)·100 u16, crr/5·10⁻⁵, cw/0.01, wind km/h + 127, draft %. Start: `01 ad`, then `45 0a` on `…0018` |
| Kinetic Smart Control                 | `e9410200…` / `…0203`       | payload XOR-ed with a running checksum seeded by the last (random) byte; `00 00` watts u16 BE · `00 02` brake u16 · `00 03` slope. Power packets on `…0201`      |
| CycleOps / Saris (Hammer, Magnus, M2) | `c0f4013a…` / `ca31a533…`   | `00 10 01` watts u16 LE, 10 bytes, at most every 3 s. Slope mode is reported not to work                                                                         |
| Bkool                                 | `f03eee01…` / `f03ee002…`   | bare FE-C pages (§2) without the ANT frame, second byte `0x25`                                                                                                   |
| Echelon Connect                       | `0bf669f1…` / write `…69f2` | `f0 cmd len payload sum`; `b1` level 1–32, `a0` keep-alive every 2 s. No power sensor: power is estimated. Newer firmware only talks to Echelon's own app        |

FTMS additions: opcode `0x04` target resistance is sent as sint16 (FTMS 1.0.1) and, if the bike refuses that, as
uint8; the range comes from `0x2AD6`.

## 12. Controllers 🟡

From `bikecontrol` and `qdomyos-zwift` (documentation only), not confirmed on hardware.

| Controller       | Service / notify char          | Format                                                                                                       |
| ---------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Zwift Play       | §6                             | `0x07` protobuf: field 1 = 0 for the right half; 2–7 buttons (0 = pressed); 8 paddle travel, zigzag −100…100 |
| Elite Square     | `347b0001…` / `…0043`, `…0045` | bytes 3–6 = bit map of pressed buttons, big-endian                                                           |
| Cycplus BC2      | Nordic UART / `6e400003…`      | bytes 6, 7 = state of + and − (1 or 4 = pressed), bytes 8, 9 = change counters                               |
| ThinkRider VS200 | `0xFEA0` / `0xFEA1`            | `f3 05 03 01 fc` up, `f3 05 03 00 fb` down, no release                                                       |
| OpenBikeControl  | `d273f680…` / `…f681`          | `01`, then pairs of button id and state; app information is written to `…f683`                               |
| Wahoo KICKR BIKE | `a026ee0d…` / `a026e03c…`      | button id u16 BE, then bit 7 = pressed + counter                                                             |
