/** English texts of the built-in templates. templates.ts itself stays German, the default language. */
import type { Language } from '@/ui/i18n';
import type { Step, Workout } from './model';

const NAMES: Record<string, { name: string; description: string; tags: string[] }> = {
  'tpl-ramp-test': {
    name: 'Ramp test',
    description:
      '5 min warm-up at 100 W, then +20 W every minute from 100 W until you cannot hold it. Ends when cadence stays below 50 rpm for 5 s. FTP = 0.75 × best 1-min power.',
    tags: ['FTP test'],
  },
  'tpl-ftp20': {
    name: '20-min FTP test',
    description:
      '20 min warm-up with 3 × 1 min at high cadence, 5 min hard, 10 min easy, then 20 min all out with virtual gears (flat, you shift yourself), cool-down. FTP = 0.95 × 20-min average.',
    tags: ['FTP test'],
  },
  'tpl-endurance-60': {
    name: "Endurance 60'",
    description: 'Easy endurance ride in zone 2.',
    tags: ['Endurance'],
  },
  'tpl-sweetspot-3x12': {
    name: "Sweet Spot 3×12'",
    description: '3 × 12 min at 90 % FTP with 4 min rest.',
    tags: ['Sweet Spot'],
  },
  'tpl-threshold-2x20': {
    name: "Threshold 2×20'",
    description: '2 × 20 min just below threshold.',
    tags: ['Threshold'],
  },
  'tpl-vo2-5x3': {
    name: "VO2max 5×3'",
    description: '5 × 3 min at 118 % FTP, 3 min rest.',
    tags: ['VO2max'],
  },
  'tpl-recovery-30': { name: "Recovery 30'", description: 'Very easy spinning.', tags: ['Recovery'] },
  'tpl-openers': {
    name: 'Race preparation (openers)',
    description: 'Short, sharp efforts on the day before a race.',
    tags: ['Race'],
  },
};

const LABELS: Record<string, string> = {
  Aufwärmen: 'Warm-up',
  Ausfahren: 'Cool-down',
  Einrollen: 'Roll in',
  Ausrollen: 'Roll out',
  Locker: 'Easy',
  Hart: 'Hard',
  'Hohe Kadenz': 'High cadence',
  Grundlage: 'Endurance',
  Schwelle: 'Threshold',
  Erholung: 'Recovery',
};

function localizeStep(s: Step): Step {
  if (s.kind === 'repeat') return { ...s, steps: s.steps.map(localizeStep) };
  if (!s.label) return s;
  // FTP20_LABEL has no entry on purpose: the FTP test finds its 20-minute lap by that label.
  return { ...s, label: LABELS[s.label] ?? s.label.replace(/^Stufe (\d+)$/, 'Step $1') };
}

/** A template in the rider's language. Own workouts keep the words their rider typed. */
export function localizeWorkout(w: Workout, lang: Language): Workout {
  const en = NAMES[w.id];
  if (lang !== 'en' || !w.builtin || !en) return w;
  return { ...w, ...en, steps: w.steps.map(localizeStep) };
}
