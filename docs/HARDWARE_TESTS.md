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

_Further sections are added phase by phase._
