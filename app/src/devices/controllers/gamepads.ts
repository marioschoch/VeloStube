/**
 * Gamepads and everything that reports itself as one (Bluetooth or USB), through the browser's Gamepad API.
 * Buttons become `pad.<name>`; they go through the same button mapping as other controllers.
 */
import type { ButtonEvent } from '../click/types';

/** Names for the standard layout; other buttons are `pad.b<n>`. */
const NAMES = [
  'a',
  'b',
  'x',
  'y',
  'l1',
  'r1',
  'l2',
  'r2',
  'select',
  'start',
  'l3',
  'r3',
  'up',
  'down',
  'left',
  'right',
  'home',
];

const POLL_MS = 30;

export function gamepadButtons(pads: readonly (Pick<Gamepad, 'buttons'> | null)[]): Set<string> {
  const down = new Set<string>();
  for (const p of pads)
    p?.buttons.forEach((b, i) => {
      if (b.pressed) down.add(`pad.${NAMES[i] ?? `b${i}`}`);
    });
  return down;
}

/** Poll while a gamepad is connected. Returns a stop function. */
export function startGamepads(emit: (e: ButtonEvent) => void): () => void {
  if (typeof window === 'undefined' || typeof navigator.getGamepads !== 'function') return () => {};
  let held = new Set<string>();
  let timer: ReturnType<typeof setInterval> | null = null;
  const poll = () => {
    const pads = navigator.getGamepads();
    const down = gamepadButtons(pads);
    for (const button of down) if (!held.has(button)) emit({ button, pressed: true });
    for (const button of held) if (!down.has(button)) emit({ button, pressed: false });
    held = down;
    if (!pads.some(Boolean) && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
  const start = () => {
    timer ??= setInterval(poll, POLL_MS);
  };
  window.addEventListener('gamepadconnected', start);
  return () => {
    window.removeEventListener('gamepadconnected', start);
    if (timer) clearInterval(timer);
    timer = null;
  };
}
