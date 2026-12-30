import { useState } from 'react';
import { useT } from '@/ui/i18n';
import sunny from '@/ui/media/weather-sunny.webp';
import evening from '@/ui/media/weather-evening.webp';
import rain from '@/ui/media/weather-rain.webp';
import fog from '@/ui/media/weather-fog.webp';
import snow from '@/ui/media/weather-snow.webp';

const VIEWS = { sunny, evening, rain, fog, snow } as const;
type View = keyof typeof VIEWS;
const ORDER = Object.keys(VIEWS) as View[];

/** The same spot on Lake Zug in five kinds of weather, for the visitor to change. */
export function WeatherWindow() {
  const t = useT();
  const [view, setView] = useState<View>('sunny');
  const [touched, setTouched] = useState(false);
  return (
    <section className="weather" aria-labelledby="weather-title">
      <div className="wrap">
        <div>
          <h2 id="weather-title">{t('landing.weather.title')}</h2>
          <p>{t('landing.weather.text')}</p>
        </div>
        <div
          className="weather-switch"
          role="group"
          aria-label={t('settings.weather')}
          onPointerEnter={() => setTouched(true)}
          onFocus={() => setTouched(true)}
        >
          {ORDER.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={v === view}
              onClick={() => {
                setTouched(true);
                setView(v);
              }}
              data-testid={`weather-${v}`}
            >
              {t(`settings.weather.${v}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="weather-pictures">
        {/* the other pictures start loading when a pointer or the focus reaches the buttons */}
        {ORDER.filter((v) => v === 'sunny' || touched).map((v) => (
          <img
            key={v}
            src={VIEWS[v]}
            alt={v === view ? t('landing.weather.alt', { weather: t(`settings.weather.${v}`) }) : ''}
            className={v === view ? 'on' : ''}
            width={1800}
            height={900}
            loading={touched ? 'eager' : 'lazy'}
          />
        ))}
      </div>
    </section>
  );
}
