import { useEffect } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
}

/**
 * Keeps the screen on while `active` (Screen Wake Lock API). The browser drops the lock when the tab
 * is hidden, so it is re-acquired when the tab becomes visible again. Silently does nothing if unsupported.
 */
export function useWakeLock(active = true): void {
  useEffect(() => {
    if (!active) return;
    const nav = navigator as Navigator & {
      wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
    };
    if (!nav.wakeLock) {
      // Bluefy (iPhone/iPad browser with Bluetooth) has a switch of its own.
      const dim = (on: boolean) => {
        try {
          void (
            navigator.bluetooth as { setScreenDimEnabled?: (on: boolean) => unknown } | undefined
          )?.setScreenDimEnabled?.(on);
        } catch {
          /* not supported */
        }
      };
      dim(false);
      return () => dim(true);
    }
    let lock: WakeLockSentinelLike | null = null;
    let disposed = false;
    const acquire = async () => {
      if (disposed || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      try {
        const l = await nav.wakeLock!.request('screen');
        if (disposed) void l.release();
        else lock = l;
      } catch {
        /* denied (e.g. battery saver) — the ride works without it */
      }
    };
    const onVisible = () => void acquire();
    void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}
