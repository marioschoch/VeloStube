import { useT } from '@/ui/i18n';

export function BleDebugPage() {
  const t = useT();
  return <h1>{t('nav.debug')}</h1>;
}
