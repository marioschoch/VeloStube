import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GpxPoint } from '@/routes/gpx';
import { SWISSTOPO_ATTRIBUTION, SWISSTOPO_TILES } from './Minimap';

interface Props {
  points: GpxPoint[];
  /** Cumulative distance of each point (m). */
  cum: number[];
  startM: number;
  endM: number;
  height?: number;
}

/** swisstopo map of a GPX track: the part that is kept in red, the cut-off start and end in grey. */
export function TrimMap({ points, cum, startM, endM, height = 300 }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const layers = useRef<{
    map: L.Map;
    kept: L.Polyline;
    head: L.Polyline;
    tail: L.Polyline;
    a: L.CircleMarker;
    b: L.CircleMarker;
  } | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const map = L.map(el.current, { zoomControl: true, attributionControl: true, keyboard: false });
    L.tileLayer(SWISSTOPO_TILES, {
      maxZoom: 19,
      maxNativeZoom: 18,
      attribution: SWISSTOPO_ATTRIBUTION,
    }).addTo(map);
    const all = points.map((p) => [p.lat, p.lon] as [number, number]);
    const cut = { color: '#8a8680', weight: 4, opacity: 0.9, dashArray: '6 6' };
    const head = L.polyline([], cut).addTo(map);
    const tail = L.polyline([], cut).addTo(map);
    const kept = L.polyline([], { color: '#e2372a', weight: 4, opacity: 0.95 }).addTo(map);
    const marker = (fill: string) =>
      L.circleMarker(all[0]!, { radius: 7, color: '#fff', weight: 2, fillColor: fill, fillOpacity: 1 }).addTo(
        map,
      );
    const a = marker('#3fc07a');
    const b = marker('#e2372a');
    map.fitBounds(L.polyline(all).getBounds(), { padding: [16, 16] });
    layers.current = { map, kept, head, tail, a, b };
    return () => {
      map.remove();
      layers.current = null;
    };
  }, [points]);

  useEffect(() => {
    const l = layers.current;
    if (!l) return;
    const total = cum[cum.length - 1] ?? 0;
    const from = startM;
    const to = total - endM;
    const at = (d: number): [number, number] => {
      let i = 1;
      while (i < points.length - 1 && cum[i]! < d) i++;
      const span = cum[i]! - cum[i - 1]!;
      const t = span > 0 ? (d - cum[i - 1]!) / span : 0;
      const p = points[i - 1]!;
      const q = points[i]!;
      return [p.lat + (q.lat - p.lat) * t, p.lon + (q.lon - p.lon) * t];
    };
    const seg = (d0: number, d1: number) => {
      if (d1 <= d0) return [];
      const out: [number, number][] = [at(d0)];
      points.forEach((p, i) => {
        if (cum[i]! > d0 && cum[i]! < d1) out.push([p.lat, p.lon]);
      });
      out.push(at(d1));
      return out;
    };
    l.head.setLatLngs(seg(0, from));
    l.tail.setLatLngs(seg(to, total));
    l.kept.setLatLngs(seg(from, to));
    l.a.setLatLng(at(from));
    l.b.setLatLng(at(to));
  }, [points, cum, startM, endM]);

  return (
    <div
      ref={el}
      style={{ height, width: '100%', borderRadius: 10, overflow: 'hidden' }}
      data-testid="trim-map"
    />
  );
}
