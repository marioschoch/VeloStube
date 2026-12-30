import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router';
import { fmtNumber, useT, type MessageKey } from '@/ui/i18n';
import { useDevices, type ConnState } from '@/store/devices';
import { useSettings } from '@/store/settings';
import { useAccount } from '@/store/account';
import { needsFtp, resolveDisplayName } from '@/store/settingsModel';
import { Brand } from './Brand';
import { ErrorBoundary } from './ErrorBoundary';
import { OnboardingPage } from '@/ui/pages/OnboardingPage';
import { LandingPage } from '@/ui/pages/LandingPage';
import { SiteFooter } from '@/ui/site/SiteFooter';

const train: { to: string; key: MessageKey; end?: boolean }[] = [
  { to: '/', key: 'nav.home', end: true },
  { to: '/fahren', key: 'nav.ride' },
  { to: '/routen', key: 'nav.routes' },
  { to: '/workouts', key: 'nav.workouts' },
  { to: '/kalender', key: 'nav.calendar' },
  { to: '/fahrten', key: 'nav.rides' },
  { to: '/gruppenfahrt', key: 'nav.group' },
];

/** Trainer connection as a dot on the "Geräte" link; spelled out in its tooltip. */
function TrainerDot() {
  const state: ConnState = useDevices((s) => s.trainer.state);
  const cls = state === 'connected' ? 'on' : state === 'connecting' || state === 'reconnecting' ? 'busy' : '';
  return <i className={`dot ${cls}`} aria-hidden />;
}

function useTrainerTitle(): string {
  const t = useT();
  const trainer = useDevices((s) => s.trainer);
  if (trainer.state === 'connected')
    return `${t('topbar.trainer')}: ${trainer.name ?? t('common.connected')}`;
  if (trainer.state === 'connecting' || trainer.state === 'reconnecting')
    return `${t('topbar.trainer')}: ${t('common.connecting')}`;
  return `${t('topbar.trainer')}: ${t('topbar.notPaired')}`;
}

function RiderSwitch() {
  const t = useT();
  const local = useSettings((s) => s.settings.displayName);
  const color = useSettings((s) => s.settings.riderColor);
  const ftp = useSettings((s) => s.settings.ftp);
  const kg = useSettings((s) => s.settings.riderWeightKg);
  const account = useAccount((s) => s.me?.name);
  const name = resolveDisplayName(local, account) || t('common.guest');
  return (
    <Link to="/einstellungen" className="rider-switch" data-testid="topbar-rider">
      <span className="avatar" style={{ background: color }} aria-hidden>
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="who">
        {name}
        <small className="num">
          FTP {ftp} W, {fmtNumber(ftp / kg, 1)} W/kg
        </small>
      </span>
    </Link>
  );
}

/**
 * The FTP is asked exactly once. While account status / first sync are pending we show a splash, so a rider
 * logging in on a new device gets their synced FTP instead of the question.
 */
function useFtpGate(): 'ready' | 'wait' | 'ask' {
  const needs = useSettings((s) => needsFtp(s.settings));
  const status = useAccount((s) => s.status);
  const firstSyncDone = useAccount((s) => s.lastSyncAt !== null || s.syncError !== null);
  if (!needs) return 'ready';
  if (status === 'unknown' || (status === 'loggedIn' && !firstSyncDone)) return 'wait';
  return 'ask';
}

export function Layout() {
  const t = useT();
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const gate = useFtpGate();
  const admin = useAccount((s) => !!s.me?.admin);
  const trainerTitle = useTrainerTitle();
  useEffect(() => {
    setMenuOpen(false);
    window.scrollTo(0, 0);
  }, [pathname]);

  if (gate === 'wait') return <div className="splash">{t('common.loading')}</div>;
  // New visitors first see what this is; the FTP question comes when they want to ride (or open a deep link).
  if (gate === 'ask') return pathname === '/' ? <LandingPage /> : <OnboardingPage />;
  if (pathname === '/start') return <Navigate to="/" replace />;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-in">
          <Brand />
          <nav id="main-nav" className={`nav${menuOpen ? ' open' : ''}`} aria-label={t('nav.main')}>
            {train.map((it) => (
              <NavLink key={it.to} to={it.to} end={it.end} className="nav-item">
                {t(it.key)}
              </NavLink>
            ))}
            <span className="spacer" />
            <NavLink to="/geraete" className="nav-item" title={trainerTitle} data-testid="topbar-devices">
              <TrainerDot />
              {t('nav.devices')}
            </NavLink>
            <NavLink to="/einstellungen" className="nav-item">
              {t('nav.settings')}
            </NavLink>
          </nav>
          <RiderSwitch />
          <button
            className="ghost menu-toggle"
            aria-label={t('nav.menu')}
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d={menuOpen ? 'M6 6l12 12M18 6 6 18' : 'M4 7h16M4 12h16M4 17h16'} />
            </svg>
          </button>
        </div>
      </header>
      <main className="main">
        <ErrorBoundary resetKey={pathname}>
          {pathname === '/' ? (
            <Outlet />
          ) : (
            <div className="page">
              <Outlet />
            </div>
          )}
        </ErrorBoundary>
      </main>
      <SiteFooter>
        {admin && (
          <Link to="/admin/routen" data-testid="nav-admin">
            {t('nav.admin')}
          </Link>
        )}
        <Link to="/willkommen">{t('nav.about')}</Link>
        <Link to="/debug/ble">{t('nav.debug')}</Link>
      </SiteFooter>
    </div>
  );
}
