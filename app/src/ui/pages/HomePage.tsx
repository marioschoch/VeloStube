import { useT } from '@/ui/i18n';

export function HomePage() {
  const t = useT();
  return <h1>{t('nav.home')}</h1>;
}
