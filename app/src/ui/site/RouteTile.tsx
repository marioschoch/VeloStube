import { useMemo } from 'react';
import { Link } from 'react-router';
import type { ProcessedRoute } from '@/routes/model';
import { fmtNumber } from '@/ui/i18n';
import { pictureOf } from './pictures';
import { factsOf } from './profile';
import { ProfileEdge } from './ProfileEdge';

/** A route in a list: its picture cut by its own profile, name and length below. */
export function RouteTile({ route }: { route: ProcessedRoute }) {
  const f = useMemo(() => factsOf(route), [route]);
  return (
    <Link className="route-tile" to={`/routen?route=${encodeURIComponent(route.id)}`}>
      <span className="route-tile-picture">
        <img src={pictureOf(route.id).small} alt="" loading="lazy" />
        <ProfileEdge profile={f.profile} />
      </span>
      <strong>{f.name}</strong>
      <span className="route-tile-facts">
        <span>{fmtNumber(f.km, 1)} km</span>
        <span>{fmtNumber(f.ascent)} m</span>
      </span>
    </Link>
  );
}
