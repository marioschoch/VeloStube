import { useT } from '@/ui/i18n';

export function GroupPage() {
  const t = useT();
  return <h1>{t('nav.group')}</h1>;
}
