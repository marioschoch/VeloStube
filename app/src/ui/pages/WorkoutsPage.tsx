import { useT } from '@/ui/i18n';

export function WorkoutsPage() {
  const t = useT();
  return <h1>{t('nav.workouts')}</h1>;
}
