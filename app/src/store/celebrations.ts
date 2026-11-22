import { create } from 'zustand';

/** Playful moments shown on the ride screen (design-system/velostube/MASTER.md, "Playful moments"). */
export type Celebration =
  | { id: number; kind: 'summit'; gainM: number; leaving?: boolean }
  | { id: number; kind: 'cheer'; name: string; color: string; self: boolean; leaving?: boolean };

type NewCelebration =
  { kind: 'summit'; gainM: number } | { kind: 'cheer'; name: string; color: string; self: boolean };

/** How long each moment stays (ms) before it leaves; the exit itself takes --dur-base (220 ms). */
const SHOW_MS = { summit: 4000, cheer: 3000 } as const;
const LEAVE_MS = 240;
/** Never stack more than this many toasts — they must not crowd the screen. */
const MAX_VISIBLE = 3;

interface CelebrationState {
  items: Celebration[];
  push: (c: NewCelebration) => void;
  clear: () => void;
}

let nextId = 1;

export const useCelebrations = create<CelebrationState>((set, get) => ({
  items: [],
  push: (c) => {
    const id = nextId++;
    const item = { ...c, id } as Celebration;
    set({ items: [...get().items, item].slice(-MAX_VISIBLE) });
    setTimeout(() => {
      set({ items: get().items.map((i) => (i.id === id ? { ...i, leaving: true } : i)) });
      setTimeout(() => set({ items: get().items.filter((i) => i.id !== id) }), LEAVE_MS);
    }, SHOW_MS[c.kind]);
  },
  clear: () => set({ items: [] }),
}));
