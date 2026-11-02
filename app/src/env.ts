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

export function hasWebBluetooth(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export const API_BASE = '';
