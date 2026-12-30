import { useAsync } from '@/ui/useAsync';
import { getRoute } from '@/routes/library';

/** A route drawn as it lies on the map, north up: the shape a GPX file has before it becomes a world. */
export function RoutePlan({ routeId, label }: { routeId: string; label: string }) {
  const { data } = useAsync(async () => {
    const r = await getRoute(routeId);
    if (!r) return null;
    const step = Math.max(1, Math.floor(r.points.length / 500));
    const pts = r.points.filter((_, i) => i % step === 0);
    const xs = pts.map((p) => p.x);
    const zs = pts.map((p) => p.z);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const k = 100 / Math.max(x1 - x0, z1 - z0);
    return {
      w: (x1 - x0) * k,
      h: (z1 - z0) * k,
      d: pts
        .map((p, i) => `${i ? 'L' : 'M'}${((p.x - x0) * k).toFixed(2)} ${((z1 - p.z) * k).toFixed(2)}`)
        .join(''),
      start: { x: (pts[0]!.x - x0) * k, y: (z1 - pts[0]!.z) * k },
    };
  }, [routeId]);
  if (!data) return <div className="route-plan" />;
  return (
    <svg className="route-plan" viewBox={`-4 -4 ${data.w + 8} ${data.h + 8}`} role="img" aria-label={label}>
      <path d={data.d} pathLength={1} />
      <circle cx={data.start.x} cy={data.start.y} r={2.4} />
    </svg>
  );
}
