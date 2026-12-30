# VeloStube Design System — "Wegweiser"

Global source of truth for how VeloStube looks, moves and feels.

- **Tokens:** [`tokens.css`](tokens.css), the same values as at the top of `app/src/ui/theme.css`
- **Page frame, landing page, hub:** `app/src/ui/site.css` and `app/src/ui/site/`
- **Ride screen:** keeps its earlier dark look ("Stube & Strasse"); [`preview.html`](preview.html) shows its HUD and
  playful moments

## Idea

A signpost at the side of a Swiss road. The page is white and quiet, the pictures of the world you ride in are big,
and one colour points the way: the red of the Swiss cycle-route signs. The signature: **the real elevation profile of
a route cuts the lower edge of its picture**.

## The mark

The gable of a house is the frame of a bicycle, and its chimney is the seat post: _Velo_ and _Stube_ in one drawing.

- `app/src/ui/components/Logo.tsx`: roof in `--red`, wheels in the text colour. Never smaller than 16 px high.
- `app/public/icons/icon.svg`: white on red, for browser tabs and home screens. The PNG icons are drawn from it;
  `icon-180.png` and `icon-maskable-512.png` have square corners because the system rounds them.
- The name beside it is set in Commissioner 800, tracking −0.02em. No flag, no gradient, no outline.

## Principles

1. **Show the world.** Pictures come from the app itself (`scripts/build-site-pictures.mjs`), never from stock.
2. **One accent.** Red marks the way on: the start sign, the chosen route, today, the profile line. Everything else is
   white, cool grey or asphalt. The Coggan zone colours are data, not decoration.
3. **One start sign per screen.** The arrow-shaped sign (`.sign`) only ever leads to a ride.
4. **Say it plainly.** Sentence case, short sentences, no labels above headings.
5. **Stay still while riding.** On the ride screen, animation only reports real state.

## Colour

| Token                                     | Value                             | Use                                      |
| ----------------------------------------- | --------------------------------- | ---------------------------------------- |
| `--ground`                                | `#ffffff`                         | Page                                     |
| `--surface` / `--raised` / `--active`     | `#f2f4f5` / `#e6eaec` / `#dae0e3` | Panels, chips, hover                     |
| `--rule` / `--control`                    | `#dde2e5` / `#868f96`             | Dividers, outlines of inputs and buttons |
| `--text` / `--muted`                      | `#1f2023` / `#535a61`             | Text                                     |
| `--red` / `--red-deep`                    | `#d52b1e` / `#b32116`             | Accent and its hover; white text on it   |
| `--red-ink`                               | `#c0251a`                         | Red text                                 |
| `--positive` / `--warning` / `--negative` | `#17744a` / `#855400` / `#ad1f16` | Status, each with a `--pill-…-bg`        |
| `--z1` … `--z7`, `--zN-ink`               | see `zones.ts`                    | Power zones as fill and as readable text |

Inside `.ride-screen` the same names carry the dark values.

## Typography

**Commissioner Variable** everywhere: a humanist sans with the voice of road signs. Weight does the work: 850 for
headlines, 750–800 for figures and section titles, 450 for text. Figures use `tabular-nums`. The ride screen keeps
Barlow Condensed for its big numbers.

## Space & shape

- Spacing scale: 4, 8, 12, 16, 24, 32, 48. Page width 1240 px. Everything is left-aligned.
- Controls are at least 44 px high. Radius 6 for controls and 8 for panels, like sheet-metal signs; pictures have
  square corners. No shadows and no decorative gradients (a white veil keeps text on the sky readable).

## Components

- **Sign** (`site/Sign.tsx`): the red arrow with its painted white line. Starts a ride.
- **Signpost** (`site/RouteStage.tsx`): arms on a pole to choose the route; the chosen arm is red.
- **Stage** / **route tile**: picture with the profile edge (`site/ProfileEdge.tsx`); the edge changes shape when the
  route changes.
- **Buttons:** `primary` (red), default outline, `ghost`, `danger`.
- **Zone badge:** `Z4 Schwelle` on the zone colour. Always number and name, never colour alone.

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

| Moment            | Trigger                                        | Behaviour                                                                           |
| ----------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Road line**     | Riding                                         | Dashed line under the HUD rolls with virtual speed                                  |
| **Heat pulse**    | Power in Z6/Z7                                 | The zone badge pulses with a soft ring                                              |
| **Heart & crank** | HR and cadence present                         | Icons beat and turn at the real bpm and rpm                                         |
| **Gipfel-Fähnli** | Reaching the top of a climb, or a higher FTP   | A Swiss flag goes up with a spring and red/white confetti                           |
| **Hopp Hopp!**    | A friend sends a cowbell in a group ride (`H`) | A toast at the screen edge with a ringing bell, gone after 3 s                      |
| **Wochenbalken**  | Home page                                      | The week as seven bars, one per day, as high as the kilometres ridden; today is red |
| **Final seconds** | Last 3 s of a workout interval                 | The countdown turns red-ink and blinks                                              |

## Do / Don't

Do: use tabular figures wherever digits change; show a zone's colour together with its label; check every page at
360 px, 820 px and 1280 px; keep contrast at 4.5 : 1 or more; honour reduced motion.

Don't: add a second accent; put text on a busy part of a picture; tween live values; celebrate in the middle of an
interval; use emoji as icons; rely on hover on the ride screen.
