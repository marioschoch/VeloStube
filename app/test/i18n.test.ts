import { describe, expect, it } from 'vitest';
import { de } from '@/ui/i18n/de';
import { en } from '@/ui/i18n/en';
import { fmtDuration, translate } from '@/ui/i18n';

describe('i18n', () => {
  it('uses Swiss German spelling (no ß)', () => {
    for (const [key, value] of Object.entries(de)) {
      expect(value, key).not.toContain('ß');
    }
  });

  it('English keys are a subset of German keys', () => {
    for (const key of Object.keys(en)) expect(de).toHaveProperty(key);
  });

  it('falls back to German and interpolates params', () => {
    expect(translate('en', 'ride.draft', { pct: 27 })).toBe('Draft 27 %');
    expect(translate('de', 'ride.draft', { pct: 27 })).toBe('Windschatten 27 %');
    expect(translate('en', 'summary.np')).toBe('NP');
  });

  it('formats durations', () => {
    expect(fmtDuration(59)).toBe('0:59');
    expect(fmtDuration(3661)).toBe('1:01:01');
  });
});
