import { create } from 'zustand';
import type { SessionSnapshotView } from '@/ride/session';

interface RideStoreState {
  view: SessionSnapshotView | null;
  setView: (v: SessionSnapshotView | null) => void;
}

/** UI-facing ride state, refreshed at ~10 Hz from the session (the 3D world reads the session directly). */
export const useRide = create<RideStoreState>((set) => ({
  view: null,
  setView: (view) => set({ view }),
}));
