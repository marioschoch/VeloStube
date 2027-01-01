import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { keyDown, keyUp, releaseAllKeys } from '@/ride/input';
import { discardRide, finishRide, getSession } from '@/ride/manager';
import { useRide } from '@/store/ride';
import { useDevices } from '@/store/devices';
import { useSettings } from '@/store/settings';
import { useT } from '@/ui/i18n';
import { RideHud } from '@/ui/hud/RideHud';
import { SimPanel } from '@/ui/components/SimPanel';
import { RideStage } from '@/ui/hud/RideStage';
import { WorkoutPanel } from '@/ui/hud/WorkoutPanel';
import { RouteMapPanel, RouteProfilePanel } from '@/ui/hud/RouteHud';
import { FpsBadge } from '@/ui/hud/FpsBadge';
import { TouchControls } from '@/ui/hud/TouchControls';
import { GearHud } from '@/ui/hud/GearHud';
import { RiderList } from '@/ui/hud/RiderList';
import {
  type QualityPreset,
  type RideMode,
  WEATHER_SETTINGS,
  type WeatherSetting,
} from '@/store/settingsModel';
import { useWakeLock } from '@/ui/useWakeLock';
import { Celebrations } from '@/ui/hud/Celebrations';
import { useRemoteHud } from '@/multiplayer/groupRide';
import { mp } from '@/multiplayer/client';

function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void document.documentElement.requestFullscreen?.().catch(() => {});
}

export function RideScreen() {
  const t = useT();
  const nav = useNavigate();
  const view = useRide((s) => s.view);
  const trainer = useDevices((s) => s.trainer);
  const settings = useSettings((s) => s.settings);
  const stage = useRide((s) => s.stage);
  const [menu, setMenu] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const updateSettings = useSettings((s) => s.update);
  const groupActive = useRemoteHud((s) => s.active);
  useWakeLock();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Esc always toggles the menu, even while a slider/input has focus.
        (document.activeElement as HTMLElement | null)?.blur?.();
        setMenu((m) => !m);
        setConfirmDiscard(false);
        e.preventDefault();
        return;
      }
      if ((e.key === 'f' || e.key === 'F') && !(e.target instanceof HTMLInputElement)) {
        toggleFullscreen();
        e.preventDefault();
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if ((e.key === 'h' || e.key === 'H') && !e.repeat && useRemoteHud.getState().active) {
        mp.cheer();
        e.preventDefault();
        return;
      }
      if (keyDown(e)) e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => keyUp(e);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAllKeys);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAllKeys);
      releaseAllKeys();
    };
  }, []);

  if (!getSession() && !saving) return <Navigate to="/fahren" replace />;
  if (!view) return null;

  async function finish() {
    setSaving(true);
    const ride = await finishRide();
    nav(ride ? `/fahrten/${ride.id}` : '/fahrten');
  }

  async function discard() {
    await discardRide();
    nav('/fahren');
  }

  const session = getSession();
  const paused = view.status === 'paused';

  return (
    <div className="ride-screen" data-testid="ride-screen">
      <RideStage />
      <RideHud />
      <Celebrations />
      <div className="ride-bottom">
        {view.workout && stage === '3d' && (
          <div className="ride-workout">
            <WorkoutPanel />
          </div>
        )}
        <div className="ride-profile">
          <RouteProfilePanel />
        </div>
      </div>
      <div className="ride-right">
        <RouteMapPanel />
        <RiderList />
        <GearHud />
      </div>
      <div className="ride-topbar">
        <span className="badge" data-testid="ride-mode">
          {t(`mode.${view.effectiveMode}` as 'mode.erg')}
          {view.effectiveMode === 'erg' &&
            ` · ${Math.round((view.workoutTargetW ?? view.ergTarget) * view.ergFactor)} W`}
        </span>
        {view.ergFactor < 0.999 && <span className="badge warn">{t('ride.lowCadence')}</span>}
        {view.draft > 0.005 && (
          <span className="badge ok" data-testid="draft-badge">
            {t('ride.draft', { pct: Math.round(view.draft * 100) })}
          </span>
        )}
        {view.lap > 1 && <span className="badge">{t('ride.lap', { n: view.lap })}</span>}
        <FpsBadge />
        <button className="ghost" onClick={() => setMenu(true)} data-testid="ride-menu-open">
          {t('ride.menu')}
          <span className="key-hint"> (Esc)</span>
        </button>
      </div>
      {trainer.state === 'reconnecting' && (
        <div className="ride-alert notice warn">{t('ride.trainerLost')}</div>
      )}
      {trainer.state === 'none' && <div className="ride-alert notice warn">{t('ride.noTrainer')}</div>}
      {paused && !menu && (
        <div className="ride-overlay" data-testid="ride-paused">
          <h1>{view.pauseReason === 'auto' ? t('ride.autoPaused') : t('ride.paused')}</h1>
          <button className="primary big" onClick={() => session?.resume()}>
            {t('ride.resume')}
            <span className="key-hint"> (Space)</span>
          </button>
        </div>
      )}
      {view.routeFinished && !menu && (
        <div className="ride-overlay" data-testid="ride-route-finished">
          <h1>{t('ride.finishTitle')}</h1>
          <div className="row">
            <button className="big" onClick={() => session?.turnAround()}>
              {t('ride.turnAround')}
            </button>
            <button className="primary big" onClick={() => void finish()} data-testid="ride-finish-route">
              {t('ride.finish')}
            </button>
          </div>
        </div>
      )}
      {menu && (
        <div className="ride-overlay" data-testid="ride-menu">
          <h1>{t('ride.menu')}</h1>
          <div className="grid" style={{ width: 'min(420px, 100%)' }}>
            <button className="big" onClick={() => setMenu(false)}>
              {t('ride.resume')}
            </button>
            {!session?.workout && (
              <label className="field">
                {t('ride.mode')}
                <select
                  value={view.mode}
                  onChange={(e) => session?.setMode(e.target.value as RideMode)}
                  data-testid="ride-mode-select"
                >
                  <option value="erg">{t('mode.erg')}</option>
                  <option value="sim">{t('mode.sim')}</option>
                  <option value="vs">{t('mode.vs')}</option>
                </select>
              </label>
            )}
            {view.mode !== 'erg' && (
              <label className="field">
                {t('settings.difficulty')}: {settings.trainerDifficultyPct} %
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={settings.trainerDifficultyPct}
                  onChange={(e) => void updateSettings({ trainerDifficultyPct: Number(e.target.value) })}
                  data-testid="ride-difficulty"
                />
              </label>
            )}
            <div className="row">
              <label className="field" style={{ flex: 1 }}>
                {t('settings.quality')}
                <select
                  value={settings.quality}
                  onChange={(e) => void updateSettings({ quality: e.target.value as QualityPreset })}
                  data-testid="ride-quality"
                >
                  <option value="low">{t('settings.quality.low')}</option>
                  <option value="medium">{t('settings.quality.medium')}</option>
                  <option value="high">{t('settings.quality.high')}</option>
                </select>
              </label>
              <label className="field" style={{ flex: 1 }}>
                {t('settings.weather')}
                <select
                  value={settings.weather}
                  onChange={(e) => void updateSettings({ weather: e.target.value as WeatherSetting })}
                  data-testid="ride-weather"
                >
                  {WEATHER_SETTINGS.map((w) => (
                    <option key={w} value={w}>
                      {t(`settings.weather.${w}`)}
                    </option>
                  ))}
                </select>
              </label>
              {document.fullscreenEnabled && (
                <button onClick={toggleFullscreen} data-testid="ride-fullscreen">
                  {t('ride.fullscreen')}
                  <span className="key-hint"> (F)</span>
                </button>
              )}
            </div>
            <button
              className="primary big"
              disabled={saving}
              onClick={() => void finish()}
              data-testid="ride-finish"
            >
              {t('ride.finish')}
            </button>
            {confirmDiscard ? (
              <div className="row">
                <button className="danger" onClick={() => void discard()} data-testid="ride-discard-confirm">
                  {t('ride.discardConfirm')}
                </button>
                <button className="ghost" onClick={() => setConfirmDiscard(false)}>
                  {t('common.cancel')}
                </button>
              </div>
            ) : (
              <button className="danger" onClick={() => setConfirmDiscard(true)} data-testid="ride-discard">
                {t('ride.discard')}
              </button>
            )}
            <p className="dim small key-hint">
              Space: {t('action.pause')} · ←/→: {t('ride.gear')} · ↑/↓: ERG ±5 W · L: {t('action.lap')} · C:{' '}
              {t('action.camera')} · F: {t('ride.fullscreen')}
              {groupActive ? ` · H: ${t('fun.cheer')}` : ''}
              {settings.autoPause ? ` · ${t('ride.autoPauseOn')}` : ''}
            </p>
          </div>
        </div>
      )}
      <TouchControls />
      <div className="ride-sim">
        <SimPanel compact />
      </div>
    </div>
  );
}
