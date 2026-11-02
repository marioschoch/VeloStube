import { useState } from 'react';
import { Link } from 'react-router';
import { getRemembered } from '@/ble/registry';
import { useDevices } from '@/store/devices';
import { useSettings } from '@/store/settings';
import { useT } from '@/ui/i18n';

const DISMISS_KEY = 'velostube.firstStepsDismissed';

function dismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

/** First-run checklist on the home page until the first ride is saved (or it is dismissed). */
export function FirstStepsCard({ hasRides }: { hasRides: boolean }) {
  const t = useT();
  const [hidden, setHidden] = useState(dismissed);
  const settingsTouched = useSettings((s) => s.settings.updatedAt > 0);
  const trainerKnown = useDevices((s) => s.trainer.state === 'connected') || !!getRemembered('trainer');
  if (hidden || hasRides) return null;
  const steps = [
    { done: settingsTouched, to: '/einstellungen', label: t('first.settings') },
    { done: trainerKnown, to: '/geraete', label: t('first.trainer') },
    { done: false, to: '/fahren', label: t('first.ride') },
  ];
  return (
    <div className="card" data-testid="first-steps">
      <div className="spread">
        <h3>{t('first.title')}</h3>
        <button
          className="ghost small"
          onClick={() => {
            try {
              localStorage.setItem(DISMISS_KEY, '1');
            } catch {
              /* ignore */
            }
            setHidden(true);
          }}
        >
          {t('first.dismiss')}
        </button>
      </div>
      <ol className="first-steps">
        {steps.map((s) => (
          <li key={s.to} className={s.done ? 'done' : ''}>
            <span aria-hidden>{s.done ? '✓' : '○'}</span> <Link to={s.to}>{s.label}</Link>
          </li>
        ))}
      </ol>
      <p className="dim small">{t('first.hint')}</p>
    </div>
  );
}
