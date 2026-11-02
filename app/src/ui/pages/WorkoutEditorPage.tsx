import { useT } from '@/ui/i18n';

export function WorkoutEditorPage() {
  const t = useT();
  return <h1>{t('nav.workouts')}</h1>;
}
