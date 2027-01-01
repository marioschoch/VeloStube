import type { ControlPreference } from '@/trainer/ways';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useSettings } from '@/store/settings';
import { useAccount } from '@/store/account';
import {
  type QualityPreset,
  type PowerSource,
  type RideMode,
  type Settings,
  type UploadPolicy,
  type VsStrategy,
  WEATHER_SETTINGS,
  type WeatherSetting,
} from '@/store/settingsModel';
import { BIKE, DRAFT, GEARS } from '@/physics/bike';
import { fmtNumber, useT, type Language, dateLocale, useLanguage } from '@/ui/i18n';
import { AccountCard } from '@/ui/components/AccountCard';

function Section({
  title,
  description,
  children,
  testId,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section className="settings-section" data-testid={testId}>
      <header>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      <div className="settings-panel">{children}</div>
    </section>
  );
}

export function SettingsPage() {
  const t = useT();
  const lang = useLanguage();
  const s = useSettings((x) => x.settings);
  const accountName = useAccount((x) => x.me?.name);
  const update = useSettings((x) => x.update);
  const set = (patch: Partial<Settings>) => void update(patch);
  const ftpDate = s.ftpSetAt > 0 ? new Date(s.ftpSetAt).toLocaleDateString(dateLocale(lang)) : '–';

  return (
    <div className="grid" style={{ gap: 0 }}>
      <div className="title-row" style={{ marginBottom: 24 }}>
        <h1>{t('settings.title')}</h1>
      </div>

      <Section title={t('settings.profile')} description={t('settings.ftpLocked')} testId="settings-profile">
        <div>
          <div className="dim small">{t('settings.ftp')}</div>
          <div className="ftp-readout" data-testid="set-ftp">
            <b>{s.ftp} W</b>
            <span className="num">
              {fmtNumber(s.ftp / s.riderWeightKg, 2)} W/kg ·{' '}
              {t(s.ftpSource === 'test' ? 'settings.ftpFromTest' : 'settings.ftpFromOnboarding', {
                date: ftpDate,
              })}
            </span>
          </div>
        </div>
        <div className="row">
          <Link className="btn" to="/fahren?workout=tpl-ramp-test" data-testid="start-ramp-test">
            {t('settings.rampTest')}
          </Link>
          <Link className="btn ghost" to="/fahren?workout=tpl-ftp20">
            {t('settings.ftp20Test')}
          </Link>
        </div>
        <div className="two">
          <label className="field">
            {t('settings.displayName')}
            <input
              value={s.displayName}
              placeholder={accountName ?? ''}
              onChange={(e) => set({ displayName: e.target.value })}
              data-testid="set-name"
            />
          </label>
          <label className="field">
            {t('settings.riderWeight')}
            <input
              type="number"
              value={s.riderWeightKg}
              step={0.5}
              min={30}
              max={200}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n) && n > 0) set({ riderWeightKg: n });
              }}
              data-testid="set-weight"
            />
          </label>
        </div>
        <label className="field">
          {t('settings.color')}
          <input type="color" value={s.riderColor} onChange={(e) => set({ riderColor: e.target.value })} />
        </label>
      </Section>

      <Section title={t('settings.bike')} description={t('settings.bikeHint')} testId="settings-bike">
        <dl className="facts-list">
          <div>
            <dt>{t('settings.bikeWeight')}</dt>
            <dd>{fmtNumber(BIKE.massKg, 1)} kg</dd>
          </div>
          <div>
            <dt>{t('settings.bikeCda')}</dt>
            <dd>{fmtNumber(BIKE.cda, 2)} m²</dd>
          </div>
          <div>
            <dt>{t('settings.bikeWheel')}</dt>
            <dd>{fmtNumber(BIKE.wheelCircumferenceM, 3)} m</dd>
          </div>
          <div>
            <dt>{t('settings.bikeGears')}</dt>
            <dd>
              {t('settings.bikeGearsValue', {
                count: GEARS.count,
                min: fmtNumber(GEARS.minRatio, 2),
                max: fmtNumber(GEARS.maxRatio, 2),
              })}
            </dd>
          </div>
          <div>
            <dt>{t('settings.bikeDraft')}</dt>
            <dd>{t('settings.bikeDraftValue', { pct: Math.round(DRAFT.cap * 100) })}</dd>
          </div>
        </dl>
      </Section>

      <Section title={t('settings.trainer')} description={t('settings.trainerHint')}>
        <label className="field">
          {t('settings.difficulty')}: {s.trainerDifficultyPct} %
          <input
            type="range"
            min={0}
            max={100}
            value={s.trainerDifficultyPct}
            onChange={(e) => set({ trainerDifficultyPct: Number(e.target.value) })}
            data-testid="set-difficulty"
          />
        </label>
        <div className="two">
          <label className="field">
            {t('settings.vsStrategy')}
            <select
              value={s.vsStrategy}
              onChange={(e) => set({ vsStrategy: e.target.value as VsStrategy })}
              data-testid="set-vs-strategy"
            >
              <option value="A">{t('settings.vsA')}</option>
              <option value="B">{t('settings.vsB')}</option>
            </select>
          </label>
          <label className="field">
            {t('settings.defaultMode')}
            <select
              value={s.freeRideMode}
              onChange={(e) => set({ freeRideMode: e.target.value as RideMode })}
            >
              <option value="sim">{t('mode.sim')}</option>
              <option value="vs">{t('mode.vs')}</option>
              <option value="erg">{t('mode.erg')}</option>
            </select>
          </label>
        </div>
        <div className="two">
          <label className="field">
            {t('settings.powerSource')}
            <select
              value={s.powerSource}
              onChange={(e) => set({ powerSource: e.target.value as PowerSource })}
              data-testid="set-power-source"
            >
              <option value="trainer">{t('settings.powerSource.trainer')}</option>
              <option value="meter">{t('settings.powerSource.meter')}</option>
            </select>
            <small>{t('settings.powerSourceHint')}</small>
          </label>
          <label className="field">
            {t('settings.trainerControl')}
            <select
              value={s.trainerControl}
              onChange={(e) => set({ trainerControl: e.target.value as ControlPreference })}
              data-testid="set-trainer-control"
            >
              <option value="auto">{t('settings.trainerControl.auto')}</option>
              <option value="erg">{t('settings.trainerControl.erg')}</option>
              <option value="sim">{t('settings.trainerControl.sim')}</option>
              <option value="level">{t('settings.trainerControl.level')}</option>
            </select>
            <small>{t('settings.trainerControlHint')}</small>
          </label>
        </div>
      </Section>

      <Section title={t('settings.ride')} description={t('settings.rideHint')}>
        <label className="check">
          <input
            type="checkbox"
            checked={s.autoPause}
            onChange={(e) => set({ autoPause: e.target.checked })}
            data-testid="set-autopause"
          />
          {t('settings.autoPause')}
        </label>
        <div className="two">
          <label className="field">
            {t('settings.upload')}
            <select
              value={s.uploadPolicy}
              onChange={(e) => set({ uploadPolicy: e.target.value as UploadPolicy })}
              data-testid="set-upload"
            >
              <option value="ask">{t('settings.upload.ask')}</option>
              <option value="auto">{t('settings.upload.auto')}</option>
              <option value="off">{t('settings.upload.off')}</option>
            </select>
          </label>
          <label className="field">
            {t('settings.quality')}
            <select
              value={s.quality}
              onChange={(e) => set({ quality: e.target.value as QualityPreset })}
              data-testid="set-quality"
            >
              <option value="low">{t('settings.quality.low')}</option>
              <option value="medium">{t('settings.quality.medium')}</option>
              <option value="high">{t('settings.quality.high')}</option>
            </select>
          </label>
        </div>
        <label className="field">
          {t('settings.weather')}
          <select
            value={s.weather}
            onChange={(e) => set({ weather: e.target.value as WeatherSetting })}
            data-testid="set-weather"
          >
            {WEATHER_SETTINGS.map((w) => (
              <option key={w} value={w}>
                {t(`settings.weather.${w}`)}
              </option>
            ))}
          </select>
          <small>{t('settings.weatherHint')}</small>
        </label>
        <label className="field">
          {t('settings.language')}
          <select
            value={s.language}
            onChange={(e) => set({ language: e.target.value as Language })}
            data-testid="set-language"
          >
            <option value="de">Deutsch (CH)</option>
            <option value="en">English</option>
          </select>
        </label>
      </Section>

      <Section title={t('settings.account')} description={t('settings.accountHint')}>
        <AccountCard embedded />
      </Section>

      <Section title={t('settings.experimental')} description={t('settings.experimentalHint')}>
        <label className="check">
          <input
            type="checkbox"
            checked={s.clickEncryptedHandshake}
            onChange={(e) => set({ clickEncryptedHandshake: e.target.checked })}
            data-testid="set-click-encrypted"
          />
          {t('settings.clickEncrypted')}
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={s.vsDebugOverlay}
            onChange={(e) => set({ vsDebugOverlay: e.target.checked })}
            data-testid="set-vs-debug"
          />
          {t('settings.vsDebug')}
        </label>
      </Section>
    </div>
  );
}
