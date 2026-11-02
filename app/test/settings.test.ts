import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings, resolveDisplayName } from '@/store/settingsModel';

describe('display name', () => {
  it('has no personal default name', () => {
    expect(DEFAULT_SETTINGS.displayName).toBe('');
    expect(normalizeSettings(undefined).displayName).toBe('');
  });

  it('prefers the locally set name', () => {
    expect(resolveDisplayName('Anna', 'Mario M.')).toBe('Anna');
  });

  it('falls back to the Strava account name', () => {
    expect(resolveDisplayName('', 'Mario M.')).toBe('Mario M.');
    expect(resolveDisplayName('   ', 'Mario M.')).toBe('Mario M.');
  });

  it('is empty for guests without a name', () => {
    expect(resolveDisplayName('', undefined)).toBe('');
    expect(resolveDisplayName('', null)).toBe('');
  });
});
