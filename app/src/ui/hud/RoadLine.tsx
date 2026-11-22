import { useEffect, useRef } from 'react';
import { useRide } from '@/store/ride';

/** Road-line pixels per metre: at 36 km/h a 40 px dash period passes ~3× per second. */
const PX_PER_M = 12;
const PERIOD_PX = 40;

/**
 * The dashed centre line of the "S" in the mark, rolling with the virtual speed (MASTER.md, "Road line").
 * Driven by requestAnimationFrame so speed changes never make the dashes jump; it stops when the rider stops
 * or pauses, and stays still under prefers-reduced-motion.
 */
export function RoadLine() {
  const el = useRef<HTMLDivElement>(null);
  const moving = useRide((s) => !!s.view && s.view.status === 'running' && s.view.speedMps > 0.5);

  useEffect(() => {
    if (!moving) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    let last = performance.now();
    let offset = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const v = useRide.getState().view?.speedMps ?? 0;
      offset = (offset + v * PX_PER_M * dt) % PERIOD_PX;
      if (el.current) el.current.style.backgroundPosition = `${-offset.toFixed(1)}px 0`;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [moving]);

  return (
    <div ref={el} className={`road${moving ? '' : ' stopped'}`} aria-hidden="true" data-testid="ride-road" />
  );
}
