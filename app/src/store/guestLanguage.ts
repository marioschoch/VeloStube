/**
 * Language a visitor picks before they have a profile. Kept out of the settings on purpose: changing those would
 * make them newer than the synced profile of a rider who is only logging in on a new device, and overwrite it.
 */
import { create } from 'zustand';
import type { Language } from '@/ui/i18n';

const KEY = 'velostube.guestLanguage';

function stored(): Language | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'de' || v === 'en' ? v : null;
  } catch {
    return null;
  }
}

export const useGuestLanguage = create<{ language: Language | null; choose: (l: Language) => void }>(
  (set) => ({
    language: stored(),
    choose(language) {
      try {
        localStorage.setItem(KEY, language);
      } catch {
        /* private mode: the choice lasts for this visit */
      }
      set({ language });
    },
  }),
);
