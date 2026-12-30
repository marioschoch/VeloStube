import { describe, expect, it } from 'vitest';
import { de } from '@/ui/i18n/de';
import { en } from '@/ui/i18n/en';
import { fmtDuration, translate, type MessageKey } from '@/ui/i18n';
import { localizeWorkout } from '@/workouts/localize';
import type { Step } from '@/workouts/model';
import { FTP20_LABEL } from '@/workouts/runner';
import { TEMPLATES } from '@/workouts/templates';

describe('i18n', () => {
  it('uses Swiss German spelling (no ß)', () => {
    for (const [key, value] of Object.entries(de)) {
      expect(value, key).not.toContain('ß');
    }
  });

  it('every text exists in English and keeps its placeholders', () => {
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort());
    for (const key of Object.keys(de) as MessageKey[]) {
      expect(holes(en[key]), key).toEqual(holes(de[key]));
      expect(en[key], key).not.toMatch(/[äöüÄÖÜ]/);
    }
  });

  it('every template has English texts, and the FTP test still finds its 20-minute lap', () => {
    const labels = (steps: Step[]): string[] =>
      steps.flatMap((s) => (s.kind === 'repeat' ? labels(s.steps) : s.label ? [s.label] : []));
    const german = /[äöü]|Stufe|Grundlage|Schwelle|Erholung|Locker|Hart|Kadenz|rollen|\bMin\./;
    for (const w of TEMPLATES) {
      const e = localizeWorkout(w, 'en');
      expect(e.description, w.id).not.toBe(w.description);
      for (const text of [e.name, e.description ?? '', ...e.tags, ...labels(e.steps)])
        expect(text, w.id).not.toMatch(german);
      expect(localizeWorkout(w, 'de')).toBe(w);
    }
    const ftp20 = localizeWorkout(
      TEMPLATES.find((w) => w.special === 'ftp20')!,
      'en',
    );
    expect(labels(ftp20.steps)).toContain(FTP20_LABEL);
  });

  it('interpolates params', () => {
    expect(translate('en', 'ride.draft', { pct: 27 })).toBe('Draft 27 %');
    expect(translate('de', 'ride.draft', { pct: 27 })).toBe('Windschatten 27 %');
    expect(translate('en', 'summary.np')).toBe('NP');
  });

  it('formats durations', () => {
    expect(fmtDuration(59)).toBe('0:59');
    expect(fmtDuration(3661)).toBe('1:01:01');
  });
});
