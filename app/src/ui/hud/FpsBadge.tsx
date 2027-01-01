import { useEffect, useState } from 'react';
import { QUALITY_DOWNGRADE_EVENT } from '@/world/quality';
import type { QualityPreset } from '@/store/settingsModel';
import { useT } from '@/ui/i18n';

/** Small FPS meter (SPEC §9.5) — fps and the active preset, plus a notice after an automatic downgrade. */
export function FpsBadge() {
  const t = useT();
  const [s, setS] = useState<{ fps: number; quality: string } | null>(null);
  const [downgraded, setDowngraded] = useState<QualityPreset | null>(null);
  useEffect(() => {
    const id = setInterval(() => {
      const w = window.__velostubeWorld;
      setS(w ? { fps: w.fps, quality: w.quality } : null);
    }, 1000);
    let hide: ReturnType<typeof setTimeout> | undefined;
    const onDowngrade = (e: Event) => {
      setDowngraded((e as CustomEvent<QualityPreset>).detail);
      clearTimeout(hide);
      hide = setTimeout(() => setDowngraded(null), 8000);
    };
    window.addEventListener(QUALITY_DOWNGRADE_EVENT, onDowngrade);
    return () => {
      clearInterval(id);
      clearTimeout(hide);
      window.removeEventListener(QUALITY_DOWNGRADE_EVENT, onDowngrade);
    };
  }, []);
  if (!s) return null;
  return (
    <>
      {downgraded && (
        <span className="badge fps-badge warn" data-testid="quality-downgraded">
          {t('ride.qualityDowngraded', { q: t(`settings.quality.${downgraded}`) })}
        </span>
      )}
      <span className={`badge fps-badge ${s.fps < 45 ? 'warn' : ''}`} data-testid="fps-badge">
        {Math.round(s.fps)} fps · {t(`settings.quality.${s.quality as QualityPreset}`)}
      </span>
    </>
  );
}
