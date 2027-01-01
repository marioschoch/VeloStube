import { useEffect, useState } from 'react';
import { hasWebBluetooth, SIM_MODE } from '@/env';

/**
 * Is Bluetooth available? On iPhone and iPad a browser extension provides it, sometimes only after the page has
 * loaded or after a trip to the settings, so this looks again.
 */
export function useBluetooth(): boolean {
  const [ok, setOk] = useState(() => SIM_MODE || hasWebBluetooth());
  useEffect(() => {
    if (ok) return;
    const check = () => {
      if (hasWebBluetooth()) setOk(true);
    };
    const timer = setInterval(check, 1000);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [ok]);
  return ok;
}
