import { useEffect, useState, type ReactNode } from 'react';
import { fmtNumber, useT } from '@/ui/i18n';
import { pictureOf } from './pictures';
import type { RouteFacts } from './profile';
import { ProfileEdge } from './ProfileEdge';

/**
 * Opening picture of the landing page and the hub: the world of one route, cut off below by that route's elevation
 * profile, with a signpost to switch between routes.
 */
export function RouteStage({
  routes,
  selected,
  onSelect,
  children,
  tall = false,
}: {
  routes: RouteFacts[];
  selected: RouteFacts;
  onSelect: (id: string) => void;
  children: ReactNode;
  tall?: boolean;
}) {
  const t = useT();
  // Only pictures that have been asked for are loaded; they stay in place so switching back is instant.
  const [seen, setSeen] = useState<string[]>([selected.id]);
  useEffect(() => setSeen((s) => (s.includes(selected.id) ? s : [...s, selected.id])), [selected.id]);
  return (
    <section className={`stage${tall ? ' tall' : ''}`} aria-label={selected.name}>
      <div className="stage-pictures">
        {seen.map((id) => {
          const p = pictureOf(id);
          return (
            <img
              key={id}
              src={p.large}
              srcSet={`${p.small} 1000w, ${p.large} 2200w`}
              sizes="100vw"
              alt=""
              className={id === selected.id ? 'on' : ''}
              fetchPriority={id === selected.id ? 'high' : 'auto'}
            />
          );
        })}
      </div>
      <div className="wrap stage-text">{children}</div>
      {routes.length > 1 && (
        <div className="wrap stage-post">
          <div className="signpost" role="group" aria-label={t('stage.choose')}>
            {routes.map((r) => (
              <button
                key={r.id}
                type="button"
                className="signpost-arm"
                aria-pressed={r.id === selected.id}
                onClick={() => onSelect(r.id)}
                data-testid={`stage-route-${r.id}`}
              >
                <span>{r.name}</span>
                <b>{fmtNumber(r.km, 1)} km</b>
              </button>
            ))}
          </div>
        </div>
      )}
      <ProfileEdge profile={selected.profile} />
    </section>
  );
}

/** Name and measurements of a route, set as plain facts below its picture. */
export function RouteFactsRow({ route, children }: { route: RouteFacts; children?: ReactNode }) {
  const t = useT();
  return (
    <div className="route-facts">
      <h2>{route.name}</h2>
      <dl>
        <div>
          <dt>{t('home.routeDistance')}</dt>
          <dd>{fmtNumber(route.km, 1)} km</dd>
        </div>
        <div>
          <dt>{t('home.routeAscent')}</dt>
          <dd>{fmtNumber(route.ascent)} m</dd>
        </div>
        <div>
          <dt>{t('home.routeTop')}</dt>
          <dd>{fmtNumber(route.top.y)} m</dd>
        </div>
      </dl>
      {children}
    </div>
  );
}
