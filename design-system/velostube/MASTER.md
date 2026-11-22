# VeloStube Design System — "Stube & Strasse"

Global source of truth for how VeloStube looks, moves and feels. A page-specific file in `pages/<page>.md`
overrides this one; otherwise these rules apply everywhere.

- **Tokens:** [`tokens.css`](tokens.css) (mirrored in `app/src/ui/theme.css`)
- **Live style guide:** [`preview.html`](preview.html) (open in a browser; the ride HUD and playful moments are
  interactive)
- **Generated with:** ui-ux-pro-max v2.15 (`--design-system --density 7 --variance 5 --motion 6`). We kept its
  style (Dark Mode OLED), its type pairing (Sports/Fitness: Barlow Condensed + Barlow), its Standard motion
  tier and its UX rules. We replaced its colour palette (generic orange/green) with the brand colours from
  `velo-stube-icon.jpg` and kept the Coggan zone colours.

## Idea

A warm evening room (the _Stube_) with the road (_Strasse_) running through it. Big condensed numbers you can
read mid-interval. Swiss red as the rider's colour. The dashed centre line of the "S" in the logo is the
signature motif. It stays calm while you ride and gets playful once you've finished.

## Dials

| Dial     | Value | Meaning for VeloStube                                                                      |
| -------- | ----- | ------------------------------------------------------------------------------------------ |
| Density  | 7     | Compact app spacing (4–48 px) and 40 px controls. Only the ride HUD numbers are oversized. |
| Variance | 5     | Calm 12-column grid. One bold element: the asphalt ride HUD.                               |
| Motion   | 6     | Standard UI motion and springs for celebrations. Nothing decorative moves during a ride.   |

## Principles

1. **Numbers first.** Live values use Barlow Condensed with tabular figures, with the unit beside them,
   smaller and muted.
2. **Colour means something.** The Coggan zone colours are the only rainbow. Swiss red marks the rider, the
   route, climbs and the start-ride button. Everything else is warm neutral.
3. **Stay still while riding.** On the ride screen, animation only reports real state: zone changes, the
   last 3 s of an interval, cadence and heartbeat, and road speed.
4. **Fun is earned.** Summit flags, cowbells and confetti follow something you did. They never cover data
   and they are skipped under `prefers-reduced-motion`.

## Colour

| Token                                     | Value                             | Use                                                   |
| ----------------------------------------- | --------------------------------- | ----------------------------------------------------- |
| `--ground`                                | `#0e0d0c`                         | Page background                                       |
| `--sunken`                                | `#0a0908`                         | Inputs                                                |
| `--surface`                               | `#181716`                         | Cards                                                 |
| `--raised` / `--active`                   | `#242221` / `#2c2a28`             | Rows, chips, hover                                    |
| `--line`                                  | `#2e2b29`                         | Row dividers inside cards only                        |
| `--control`                               | `#4a4643`                         | Outlines of secondary buttons and inputs              |
| `--text` / `--muted` / `--faint`          | `#f7f2ea` / `#b5ada4` / `#8c847c` | 17.9 : 1 / 8.6 : 1 / 5.2 : 1 on ground                |
| `--red`                                   | `#e2372a`                         | Fills only: start ride, rider marker, route, climbs   |
| `--red-ink`                               | `#ff6a5c`                         | Red text (6.6 : 1). Never use `--red` for small text. |
| `--cream`                                 | `#fff4e6`                         | Primary button, focus ring, progress fills            |
| `--asphalt` / `--asphalt-deep`            | `#2a2a2e` / `#1c1c1f`             | Ride HUD, `--hud-bg` over the 3D world                |
| `--positive` / `--warning` / `--negative` | `#3fc07a` / `#f2b33d` / `#ff6b6b` | Status, each with a `-wash` background                |
| `--z1` … `--z7`                           | see `zones.ts`                    | Power zones (≤55, 75, 90, 105, 120, 150, >150 % FTP)  |

## Typography

| Role      | Face                 | Size / line height | Notes                                      |
| --------- | -------------------- | ------------------ | ------------------------------------------ |
| HUD       | Barlow Condensed 700 | 88–148 / 0.85      | Power on the ride screen, `tabular-nums`   |
| Display 1 | Barlow Condensed 700 | 48 / 0.95          | Uppercase. Overlays ("Ziel erreicht!")     |
| Title     | Barlow Condensed 700 | 30 / 1             | Uppercase. Page `h1`                       |
| Display 2 | Barlow Condensed 600 | 32 / 1             | Workout names, KPIs                        |
| Section   | Barlow 600           | 17 / 1.3           | Card `h2`                                  |
| Body      | Barlow 400           | 15 / 1.5           | UI text                                    |
| Small     | Barlow 400           | 13 / 1.45          | Meta                                       |
| Label     | Barlow 600           | 12, +0.08em, upper | Metric labels                              |
| Mono      | system mono          | 12.5               | Only for BLE UUIDs, hex frames, room codes |

## Space & shape

- Spacing scale: 4 · 8 · 12 · 16 · 24 · 32 · 48. Gutter 16, card padding 20–24, gap between sections 24–48.
- Controls are 40 px high. Ride-screen targets are at least 44 px.
- Radius: 8 for inputs and inner rows, 14 for cards and panels, pill for buttons and chips.
- No shadows, gradients or blur on resting cards. Elevation is a lightness step.

## Components

- **Buttons:** `primary` (cream, the main action on a page), `go` (red, **only** starts a ride, at most once
  per screen), default outline, `ghost`, `danger`. All are pills with an 80 ms press scale.
- **Badges/pills:** `ok`, `warn`, `err` on their wash colour, plus a neutral style.
- **Zone badge:** `Z4 Threshold` on the zone colour. Always the number and the name, never colour alone.
- **Metric:** uppercase label, condensed value, muted unit.
- **Panels over 3D:** `--hud-bg`, radius 14, no blur.

## Motion

| Token         | Duration | Easing   | Use                                             |
| ------------- | -------- | -------- | ----------------------------------------------- |
| `--dur-press` | 80 ms    | out      | Button press scale                              |
| `--dur-quick` | 140 ms   | out      | Hover, focus, chips                             |
| `--dur-base`  | 220 ms   | out / in | Zone colour change, panels; exits use `ease-in` |
| `--dur-slow`  | 360 ms   | out      | Sheets, toasts entering                         |
| `--dur-party` | 600 ms   | spring   | Summit flag, badges, toggles                    |

Rules: animate only `transform` and `opacity`. Exits are faster than entrances. Never tween live values
(a power reading that counts up is wrong for 300 ms). No overshoot on data. `prefers-reduced-motion` stops
the road line, the pulses and the confetti, and celebrations become a plain toast.

## Playful moments

| Moment             | Trigger                                        | Behaviour                                                                       |
| ------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------- |
| **Road line**      | Riding                                         | Dashed line under the HUD rolls with virtual speed                              |
| **Heat pulse**     | Power in Z6/Z7                                 | The zone badge pulses with a soft ring                                          |
| **Heart & crank**  | HR and cadence present                         | Icons beat and turn at the real bpm and rpm                                     |
| **Gipfel-Fähnli**  | Reaching the top of a climb, or a higher FTP   | A Swiss flag goes up with a spring and red/white confetti                       |
| **Hopp Hopp!**     | A friend sends a cowbell in a group ride (`H`) | A toast at the screen edge with a ringing bell, gone after 3 s                  |
| **Kilometerstein** | Home page                                      | Week as milestone stones: ridden days are cream, today has a dashed red outline |
| **Final seconds**  | Last 3 s of a workout interval                 | The countdown turns red-ink and blinks                                          |

## Do / Don't

Do: use tabular numbers wherever digits change · show a zone's colour together with its label · one red
button per screen · `--red-ink` for red text · aria-live for interval and cheer messages · SVG icons with a
2 px stroke · honour reduced motion.

Don't: tween live values · celebrate in the middle of an interval · use shadows, gradients or blur on
resting cards · use emoji as icons · use a rainbow outside the zone scale · animate width or height · rely
on hover-only affordances on the ride screen.
