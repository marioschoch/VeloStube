import { useEffect } from 'react';
import { DEFAULT_ROUTE_ID, listRoutes } from '@/routes/library';
import { fmtNumber, useT } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { ROUTE_KIND, routeKind } from '@/ui/routeKind';
import { ElevationProfile } from './ElevationProfile';

export function RoutePicker({
  value,
  onChange,
  profile = true,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  /** Show the elevation profile below (off where the picture of the route already carries it). */
  profile?: boolean;
}) {
  const t = useT();
  const { data: routes } = useAsync(() => listRoutes(), []);
  const selected = (routes ?? []).find((r) => r.id === (value ?? DEFAULT_ROUTE_ID));
  useEffect(() => {
    if (!value && routes?.length) onChange(DEFAULT_ROUTE_ID);
  }, [value, routes, onChange]);
  return (
    <div className="grid" style={{ gap: 8 }}>
      <select
        value={value ?? DEFAULT_ROUTE_ID}
        onChange={(e) => onChange(e.target.value)}
        data-testid="setup-route"
      >
        {(routes ?? []).map((r) => (
          <option key={r.id} value={r.id}>
            {r.meta.name} · {fmtNumber(r.meta.distanceM / 1000, 1)} km · {Math.round(r.meta.ascentM)}{' '}
            {t('common.climbUnit')} · {t(ROUTE_KIND[routeKind(r)])}
          </option>
        ))}
      </select>
      {profile && selected && <ElevationProfile route={selected} showAhead={false} height={60} />}
    </div>
  );
}
