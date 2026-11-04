import { useEffect } from 'react';
import { listRoutes } from '@/routes/library';
import { DEMO_ROUTE_ID } from '@/routes/demo';
import { fmtNumber, useT } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { ROUTE_KIND, routeKind } from '@/ui/routeKind';
import { ElevationProfile } from './ElevationProfile';

export function RoutePicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const t = useT();
  const { data: routes } = useAsync(() => listRoutes(), []);
  const selected = (routes ?? []).find((r) => r.id === (value ?? DEMO_ROUTE_ID));
  useEffect(() => {
    if (!value && routes?.length) onChange(DEMO_ROUTE_ID);
  }, [value, routes, onChange]);
  return (
    <div className="grid" style={{ gap: 8 }}>
      <select
        value={value ?? DEMO_ROUTE_ID}
        onChange={(e) => onChange(e.target.value)}
        data-testid="setup-route"
      >
        {(routes ?? []).map((r) => (
          <option key={r.id} value={r.id}>
            {r.meta.name} · {fmtNumber(r.meta.distanceM / 1000, 1)} km · {Math.round(r.meta.ascentM)} hm ·{' '}
            {t(ROUTE_KIND[routeKind(r)])}
          </option>
        ))}
      </select>
      {selected && <ElevationProfile route={selected} showAhead={false} height={60} />}
    </div>
  );
}
