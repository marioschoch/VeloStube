import { useEffect } from 'react';
import { Route, Routes } from 'react-router';
import { Layout } from './ui/components/Layout';
import { HomePage } from './ui/pages/HomePage';
import { DevicesPage } from './ui/pages/DevicesPage';
import { RideSetupPage } from './ui/pages/RideSetupPage';
import { RideScreen } from './ui/pages/RideScreen';
import { WorkoutsPage } from './ui/pages/WorkoutsPage';
import { WorkoutEditorPage } from './ui/pages/WorkoutEditorPage';
import { CalendarPage } from './ui/pages/CalendarPage';
import { RoutesPage } from './ui/pages/RoutesPage';
import { RidesPage } from './ui/pages/RidesPage';
import { RideSummaryPage } from './ui/pages/RideSummaryPage';
import { GroupPage } from './ui/pages/GroupPage';
import { SettingsPage } from './ui/pages/SettingsPage';
import { BleDebugPage } from './ui/pages/BleDebugPage';
import { NotFoundPage } from './ui/pages/NotFoundPage';
import { useSettings } from './store/settings';
import { SIM_MODE } from './env';
import { useT } from './ui/i18n';
import { bootstrap } from './bootstrap';

export function App() {
  const loaded = useSettings((s) => s.loaded);
  const t = useT();

  useEffect(() => {
    void bootstrap();
  }, []);

  if (!loaded) return <div className="main dim">{t('common.loading')}</div>;

  return (
    <>
      <Routes>
        <Route path="/fahren/live" element={<RideScreen />} />
        <Route element={<Layout />}>
          <Route index element={<HomePage />} />
          <Route path="geraete" element={<DevicesPage />} />
          <Route path="fahren" element={<RideSetupPage />} />
          <Route path="workouts" element={<WorkoutsPage />} />
          <Route path="workouts/:id" element={<WorkoutEditorPage />} />
          <Route path="kalender" element={<CalendarPage />} />
          <Route path="routen" element={<RoutesPage />} />
          <Route path="fahrten" element={<RidesPage />} />
          <Route path="fahrten/:id" element={<RideSummaryPage />} />
          <Route path="gruppenfahrt" element={<GroupPage />} />
          <Route path="join/:code" element={<GroupPage />} />
          <Route path="einstellungen" element={<SettingsPage />} />
          <Route path="debug/ble" element={<BleDebugPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
      {SIM_MODE && <div className="sim-banner">{t('misc.simBanner')}</div>}
    </>
  );
}
