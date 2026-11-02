import { useT } from '@/ui/i18n';

export function DevicesPage() {
  const t = useT();
  return <h1>{t('nav.devices')}</h1>;
}
