import { useT } from '@/ui/i18n';

export function RideSummaryPage() {
  const t = useT();
  return <h1>{t('summary.title')}</h1>;
}
