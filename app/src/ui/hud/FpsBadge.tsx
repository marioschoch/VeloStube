import { useEffect, useState } from 'react';

/** Small FPS meter (SPEC §9.5) — shows fps and the active quality preset. */
export function FpsBadge() {
  const [s, setS] = useState<{ fps: number; quality: string } | null>(null);
  useEffect(() => {
    const id = setInterval(() => {
      const w = window.__swiztWorld;
      setS(w ? { fps: w.fps, quality: w.quality } : null);
    }, 1000);
    return () => clearInterval(id);
  }, []);
  if (!s) return null;
  return (
    <span className={`badge ${s.fps < 45 ? 'warn' : ''}`} data-testid="fps-badge">
      {Math.round(s.fps)} fps · {s.quality}
    </span>
  );
}
