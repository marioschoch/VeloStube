import { useT } from '@/ui/i18n';

export function RoutesPage() {
  const t = useT();
  return <h1>{t('nav.routes')}</h1>;
}
