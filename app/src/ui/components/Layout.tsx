import { NavLink, Outlet, useLocation } from 'react-router';
import { useT, type MessageKey } from '@/ui/i18n';
import { ErrorBoundary } from './ErrorBoundary';

const items: { to: string; key: MessageKey; end?: boolean }[] = [
  { to: '/', key: 'nav.home', end: true },
  { to: '/fahren', key: 'nav.ride' },
  { to: '/geraete', key: 'nav.devices' },
  { to: '/workouts', key: 'nav.workouts' },
  { to: '/kalender', key: 'nav.calendar' },
  { to: '/routen', key: 'nav.routes' },
  { to: '/fahrten', key: 'nav.rides' },
  { to: '/gruppenfahrt', key: 'nav.group' },
  { to: '/einstellungen', key: 'nav.settings' },
];

export function Layout() {
  const t = useT();
  const { pathname } = useLocation();
  return (
    <div className="shell">
      <nav className="nav" aria-label="Hauptnavigation">
        <div className="brand">
          <span className="flag" aria-hidden />
          {t('app.name')}
        </div>
        {items.map((it) => (
          <NavLink key={it.to} to={it.to} end={it.end}>
            {t(it.key)}
          </NavLink>
        ))}
        <div className="spacer" />
        <NavLink to="/debug/ble">{t('nav.debug')}</NavLink>
      </nav>
      <main className="main">
        <div className="page">
          <ErrorBoundary resetKey={pathname}>
            <Outlet />
          </ErrorBoundary>
        </div>
      </main>
    </div>
  );
}
