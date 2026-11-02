import { useT } from '@/ui/i18n';

export function CalendarPage() {
  const t = useT();
  return <h1>{t('nav.calendar')}</h1>;
}
