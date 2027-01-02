import type { Language } from '@/ui/i18n';

/** English names of built-in routes; one that is all place names (Nods – Chasseral – Nods) needs none. */
const ENGLISH_NAMES: Record<string, string> = {
  'builtin-zugersee': 'Around Lake Zug',
  'builtin-zuerich-wm': 'Zürich – 2024 Worlds circuit',
  'builtin-lavaux': 'Lavaux – Corniche and Lake Geneva',
  'builtin-lac-de-joux': 'Around the Lac de Joux',
};

export function builtinName(route: { id: string; name: string }, lang: Language): string {
  return (lang === 'en' && ENGLISH_NAMES[route.id]) || route.name;
}
