/**
 * Runtime environment flags.
 * `?sim=1` (once per tab, remembered in sessionStorage) switches all device pairing to the simulator (SPEC §15).
 */
function readSimFlag(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.has('sim')) {
      const on = params.get('sim') !== '0';
      sessionStorage.setItem('velostube.sim', on ? '1' : '0');
      return on;
    }
    return sessionStorage.getItem('velostube.sim') === '1';
  } catch {
    return false;
  }
}

export const SIM_MODE = readSimFlag();

/** Checked on every call: on iPhone/iPad an extension adds Bluetooth a moment after the page has loaded. */
export function hasWebBluetooth(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.bluetooth?.requestDevice === 'function';
}

export type Platform = 'ios' | 'android' | 'mac' | 'windows' | 'linux' | 'other';

/** Operating system, for the right Bluetooth instructions. An iPad calls itself a Mac but has a touch screen. */
export function platformOf(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): Platform {
  const ua = nav.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/Macintosh/.test(ua)) return 'mac';
  if (/Windows/.test(ua)) return 'windows';
  if (/Linux|CrOS/.test(ua)) return 'linux';
  return 'other';
}

export function platform(): Platform {
  return typeof navigator === 'undefined' ? 'other' : platformOf(navigator);
}

export const API_BASE = '';
