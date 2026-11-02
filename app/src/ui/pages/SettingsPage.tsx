import { useSettings } from '@/store/settings';
import { useAccount } from '@/store/account';
import type { QualityPreset, RideMode, Settings, UploadPolicy, VsStrategy } from '@/store/settingsModel';
import { defaultGear, gearRatios, physicalRatio } from '@/physics/gearing';
import { fmtNumber, useT, type Language } from '@/ui/i18n';
import { AccountCard } from '@/ui/components/AccountCard';

function NumberField({
  label,
  value,
  step = 1,
  min,
  max,
  onChange,
  testId,
}: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  onChange: (n: number) => void;
  testId?: string;
}) {
  return (
    <label className="field">
      {label}
      <input
        type="number"
        value={value}
        step={step}
        min={min}
        max={max}
        data-testid={testId}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(n);
        }}
      />
    </label>
  );
}

export function SettingsPage() {
  const t = useT();
  const s = useSettings((x) => x.settings);
  const accountName = useAccount((x) => x.me?.name);
  const update = useSettings((x) => x.update);
  const set = (patch: Partial<Settings>) => void update(patch);
  const ratios = gearRatios(s.gears);
  const def = defaultGear(ratios, physicalRatio(s.chainringTeeth, s.cogTeeth));

  return (
    <div className="grid">
      <h1>{t('settings.title')}</h1>
      <AccountCard />
      <div className="grid cols-2">
        <div className="card grid">
          <h2>{t('settings.profile')}</h2>
          <label className="field">
            {t('settings.displayName')}
            <input
              value={s.displayName}
              placeholder={accountName ?? ''}
              onChange={(e) => set({ displayName: e.target.value })}
              data-testid="set-name"
            />
          </label>
          <NumberField
            label={t('settings.ftp')}
            value={s.ftp}
            min={50}
            max={600}
            onChange={(ftp) => set({ ftp })}
            testId="set-ftp"
          />
          <NumberField
            label={t('settings.riderWeight')}
            value={s.riderWeightKg}
            step={0.5}
            onChange={(riderWeightKg) => set({ riderWeightKg })}
          />
          <NumberField
            label={t('settings.bikeWeight')}
            value={s.bikeWeightKg}
            step={0.1}
            onChange={(bikeWeightKg) => set({ bikeWeightKg })}
          />
          <NumberField label={t('settings.cda')} value={s.cda} step={0.01} onChange={(cda) => set({ cda })} />
          <label className="field">
            Farbe
            <input
              type="color"
              value={s.riderColor}
              onChange={(e) => set({ riderColor: e.target.value })}
              style={{ height: 44 }}
            />
          </label>
        </div>
        <div className="card grid">
          <h2>{t('settings.bike')}</h2>
          <NumberField
            label={t('settings.chainring')}
            value={s.chainringTeeth}
            min={20}
            max={60}
            onChange={(chainringTeeth) => set({ chainringTeeth })}
            testId="set-chainring"
          />
          <NumberField
            label={t('settings.cog')}
            value={s.cogTeeth}
            min={9}
            max={36}
            onChange={(cogTeeth) => set({ cogTeeth })}
          />
          <NumberField
            label={t('settings.wheel')}
            value={s.wheelCircumferenceM}
            step={0.001}
            onChange={(wheelCircumferenceM) => set({ wheelCircumferenceM })}
          />
          <h3>{t('settings.gears')}</h3>
          <div className="grid cols-3">
            <NumberField
              label={t('settings.gearCount')}
              value={s.gears.count}
              min={2}
              max={40}
              onChange={(count) => set({ gears: { ...s.gears, count } })}
            />
            <NumberField
              label={t('settings.gearMin')}
              value={s.gears.minRatio}
              step={0.05}
              onChange={(minRatio) => set({ gears: { ...s.gears, minRatio } })}
            />
            <NumberField
              label={t('settings.gearMax')}
              value={s.gears.maxRatio}
              step={0.05}
              onChange={(maxRatio) => set({ gears: { ...s.gears, maxRatio } })}
            />
          </div>
          <p className="dim small">
            Physisch {s.chainringTeeth}/{s.cogTeeth} ={' '}
            {fmtNumber(physicalRatio(s.chainringTeeth, s.cogTeeth), 2)} → Startgang {def} (
            {fmtNumber(ratios[def - 1] ?? 0, 2)}). Gänge: {ratios.map((r) => fmtNumber(r, 2)).join(' · ')}
          </p>
        </div>
        <div className="card grid">
          <h2>{t('settings.trainer')}</h2>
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
              value={s.defaultFreeRideMode}
              onChange={(e) => set({ defaultFreeRideMode: e.target.value as RideMode })}
            >
              <option value="vs">{t('mode.vs')}</option>
              <option value="sim">{t('mode.sim')}</option>
              <option value="erg">{t('mode.erg')}</option>
            </select>
          </label>
          <h3>{t('settings.draft')}</h3>
          <div className="grid cols-3">
            <NumberField
              label="Voll bis (m)"
              value={s.draft.fullGapM}
              step={0.1}
              onChange={(fullGapM) => set({ draft: { ...s.draft, fullGapM } })}
            />
            <NumberField
              label="Null ab (m)"
              value={s.draft.zeroGapM}
              step={0.5}
              onChange={(zeroGapM) => set({ draft: { ...s.draft, zeroGapM } })}
            />
            <NumberField
              label="Reduktion"
              value={s.draft.maxReduction}
              step={0.01}
              onChange={(maxReduction) => set({ draft: { ...s.draft, maxReduction } })}
            />
            <NumberField
              label="Bonus mehrere"
              value={s.draft.multiBonus}
              step={0.01}
              onChange={(multiBonus) => set({ draft: { ...s.draft, multiBonus } })}
            />
            <NumberField
              label="Maximum"
              value={s.draft.cap}
              step={0.01}
              onChange={(cap) => set({ draft: { ...s.draft, cap } })}
            />
          </div>
        </div>
        <div className="card grid">
          <h2>{t('settings.ride')}</h2>
          <label className="check">
            <input
              type="checkbox"
              checked={s.autoPause}
              onChange={(e) => set({ autoPause: e.target.checked })}
              data-testid="set-autopause"
            />
            {t('settings.autoPause')}
          </label>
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
          <label className="field">
            {t('settings.language')}
            <select value={s.language} onChange={(e) => set({ language: e.target.value as Language })}>
              <option value="de">Deutsch (CH)</option>
              <option value="en">English</option>
            </select>
          </label>
          <h3>{t('settings.experimental')}</h3>
          <label className="check">
            <input
              type="checkbox"
              checked={s.clickEnabled}
              onChange={(e) => set({ clickEnabled: e.target.checked })}
              data-testid="set-click"
            />
            {t('settings.clickFlag')}
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={s.clickEncryptedHandshake}
              disabled={!s.clickEnabled}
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
        </div>
      </div>
    </div>
  );
}
