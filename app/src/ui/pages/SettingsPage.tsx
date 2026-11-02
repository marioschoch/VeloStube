import { useT } from '@/ui/i18n';

export function SettingsPage() {
  const t = useT();
  return <h1>{t('nav.settings')}</h1>;
}
