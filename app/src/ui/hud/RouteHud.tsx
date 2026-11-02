import { useMemo } from 'react';
import { useRide } from '@/store/ride';
import { useSettings } from '@/store/settings';
import { getSession } from '@/ride/manager';
import { Minimap, type MapRider } from '@/ui/components/Minimap';
import { ElevationProfile } from '@/ui/components/ElevationProfile';
import { useRemoteRiders } from '@/ui/hud/useRemoteRiders';

/** Minimap (top right) and elevation profile (bottom right) for the active route. */
export function RouteMapPanel() {
  const v = useRide((s) => s.view);
  const color = useSettings((s) => s.settings.riderColor);
  const others = useRemoteRiders();
  const route = getSession()?.course.route ?? null;
  const lat = v?.sample.lat;
  const lon = v?.sample.lon;
  const riders = useMemo<MapRider[]>(() => {
    const list: MapRider[] = others.map((o) => ({ id: o.id, lat: o.lat, lon: o.lon, color: o.color }));
    if (lat !== undefined && lon !== undefined) list.push({ id: 'self', lat, lon, color, self: true });
    return list;
  }, [others, lat, lon, color]);
  if (!route || !v) return null;
  return (
    <div className="panel" data-testid="minimap-panel">
      <Minimap
        route={route}
        riders={riders}
        follow
        height={200}
        zoom={14}
        interactive={false}
        testId="minimap"
      />
    </div>
  );
}

export function RouteProfilePanel() {
  const v = useRide((s) => s.view);
  const route = getSession()?.course.route ?? null;
  if (!route || !v) return null;
  return (
    <div className="panel" style={{ width: 520 }}>
      <ElevationProfile route={route} positionM={v.courseD} height={70} testId="ride-profile" />
    </div>
  );
}
