import type { Language } from '@/ui/i18n';

/** English names of built-in routes; one that is all place names (Nods – Chasseral – Nods) needs none. */
const ENGLISH_NAMES: Record<string, string> = { 'builtin-zugersee': 'Around Lake Zug' };

export function builtinName(route: { id: string; name: string }, lang: Language): string {
  return (lang === 'en' && ENGLISH_NAMES[route.id]) || route.name;
}
