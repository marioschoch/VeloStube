import { useT } from '@/ui/i18n';

export function RidesPage() {
  const t = useT();
  return <h1>{t('nav.rides')}</h1>;
}
