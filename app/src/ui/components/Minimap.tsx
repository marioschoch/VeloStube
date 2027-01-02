import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { ProcessedRoute } from '@/routes/model';

export const SWISSTOPO_TILES =
  'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg';
export const SWISSTOPO_ATTRIBUTION =
  '© <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noreferrer">swisstopo</a>';

export const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';

export interface MapRider {
  id: string;
  lat: number;
  lon: number;
  color: string;
  self?: boolean;
}

interface Props {
  route: ProcessedRoute;
  riders?: MapRider[];
  follow?: boolean;
  height?: number;
  zoom?: number;
  interactive?: boolean;
  highlightClimbs?: boolean;
  testId?: string;
}

/** Leaflet minimap with swisstopo WMTS tiles (colour pixel map) + attribution (SPEC §8.4). */
export function Minimap({
  route,
  riders = [],
  follow = false,
  height = 220,
  zoom = 14,
  interactive = true,
  highlightClimbs = true,
  testId,
}: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const markers = useRef(new Map<string, L.CircleMarker>());

  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, {
      zoomControl: interactive,
      attributionControl: true,
      dragging: interactive,
      scrollWheelZoom: interactive,
      doubleClickZoom: interactive,
      boxZoom: false,
      keyboard: false,
    });
    L.tileLayer(SWISSTOPO_TILES, {
      maxZoom: 19,
      maxNativeZoom: 18,
      attribution: SWISSTOPO_ATTRIBUTION,
    }).addTo(m);
    if (route.meta.osmTrack) m.attributionControl.addAttribution(OSM_ATTRIBUTION);
    const latlngs = route.points.map((p) => [p.lat, p.lon] as [number, number]);
    if (route.meta.loop && latlngs.length) latlngs.push(latlngs[0]!);
    const line = L.polyline(latlngs, { color: '#e2372a', weight: 4, opacity: 0.9 }).addTo(m);
    if (highlightClimbs) {
      for (const c of route.climbs) {
        const seg = route.points
          .filter((p) => p.d >= c.startD && p.d <= c.endD)
          .map((p) => [p.lat, p.lon] as [number, number]);
        if (seg.length > 1) L.polyline(seg, { color: '#f77f00', weight: 6, opacity: 0.9 }).addTo(m);
      }
    }
    m.fitBounds(line.getBounds(), { padding: [12, 12] });
    map.current = m;
    const mk = markers.current;
    return () => {
      m.remove();
      map.current = null;
      mk.clear();
    };
  }, [route, interactive, highlightClimbs]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const seen = new Set<string>();
    for (const r of riders) {
      seen.add(r.id);
      let mk = markers.current.get(r.id);
      if (!mk) {
        mk = L.circleMarker([r.lat, r.lon], {
          radius: r.self ? 8 : 6,
          color: '#fff',
          weight: 2,
          fillColor: r.color,
          fillOpacity: 1,
        }).addTo(m);
        markers.current.set(r.id, mk);
      }
      mk.setLatLng([r.lat, r.lon]);
      if (r.self) mk.bringToFront();
      if (r.self && follow)
        m.setView([r.lat, r.lon], Math.max(m.getZoom() || zoom, zoom), { animate: false });
    }
    for (const [id, mk] of markers.current) {
      if (!seen.has(id)) {
        mk.remove();
        markers.current.delete(id);
      }
    }
  }, [riders, follow, zoom]);

  return (
    <div
      ref={el}
      style={{ height, width: '100%', borderRadius: 10, overflow: 'hidden' }}
      data-testid={testId}
    />
  );
}
