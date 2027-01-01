import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  needsFtp,
  normalizeSettings,
  resolveDisplayName,
  totalMassKg,
} from '@/store/settingsModel';
import { BIKE } from '@/physics/bike';
import { getSettings, useSettings } from '@/store/settings';
import { applyTestedFtp, setInitialFtp } from '@/store/ftp';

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

describe('default ride mode', () => {
  it('is SIM, also for settings stored with the old default', () => {
    expect(DEFAULT_SETTINGS.freeRideMode).toBe('sim');
    const old = (defaultFreeRideMode: string) => normalizeSettings({ defaultFreeRideMode } as never);
    expect(old('vs').freeRideMode).toBe('sim');
    expect(old('erg').freeRideMode).toBe('erg');
    expect(old('vs')).not.toHaveProperty('defaultFreeRideMode');
    expect(normalizeSettings({ freeRideMode: 'vs' }).freeRideMode).toBe('vs');
  });

  it('keeps virtual gears without any controller', () => {
    expect(normalizeSettings({ freeRideMode: 'vs' }).freeRideMode).toBe('vs');
  });

  it('retires the Click switch and repairs unknown trainer settings', () => {
    const s = normalizeSettings({ clickEnabled: true, powerSource: 'x', trainerControl: 'y' } as never);
    expect(s).not.toHaveProperty('clickEnabled');
    expect(s.powerSource).toBe('trainer');
    expect(s.trainerControl).toBe('auto');
  });

  it('knows the buttons of newer controllers even with a stored older mapping', () => {
    const s = normalizeSettings({ buttonMapping: { 'click.plus': 'lap' } });
    expect(s.buttonMapping['click.plus']).toBe('lap');
    expect(s.buttonMapping['play.paddleR']).toBe('shiftUp');
  });
});

describe('fixed bike and the FTP rules', () => {
  it('drops retired settings (bike, CdA, gears, wheel, draft) from stored data', () => {
    const s = normalizeSettings({
      ftp: 260,
      bikeWeightKg: 9,
      cda: 0.32,
      chainringTeeth: 34,
      gears: { count: 30 },
      draft: { cap: 1 },
      wheelCircumferenceM: 2.2,
    } as never);
    for (const k of ['bikeWeightKg', 'cda', 'chainringTeeth', 'gears', 'draft', 'wheelCircumferenceM'])
      expect(s).not.toHaveProperty(k);
    expect(s.ftp).toBe(260);
    expect(needsFtp(s)).toBe(true); // older settings without a confirmed FTP: asked once
  });

  it('uses a 7.2 kg standard road bike with CdA 0.36 m²', () => {
    expect(BIKE.massKg).toBe(7.2);
    expect(BIKE.cda).toBeCloseTo(0.36, 6);
    expect(totalMassKg({ riderWeightKg: 70 })).toBeCloseTo(77.2, 6);
  });

  it('asks for the FTP once; afterwards only a test changes it', async () => {
    await useSettings.getState().replace(normalizeSettings({ ftp: 200, ftpSetAt: 0 }));
    expect(await setInitialFtp(30)).toBe(false); // out of range
    expect(await setInitialFtp(231, 68)).toBe(true);
    expect(getSettings()).toMatchObject({ ftp: 231, riderWeightKg: 68, ftpSource: 'onboarding' });
    expect(needsFtp(getSettings())).toBe(false);
    // a second "first" FTP is refused
    expect(await setInitialFtp(300)).toBe(false);
    expect(getSettings().ftp).toBe(231);
    // a completed test sets it
    expect(await applyTestedFtp(244)).toBe(231);
    expect(getSettings()).toMatchObject({ ftp: 244, ftpSource: 'test' });
  });
});
