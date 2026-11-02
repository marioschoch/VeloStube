import { useT } from '@/ui/i18n';

/** Account / Strava login — implemented in P6. */
export function AccountCard() {
  const t = useT();
  return (
    <div className="card">
      <h2>{t('settings.account')}</h2>
      <p className="dim">{t('settings.guest')}</p>
    </div>
  );
}
