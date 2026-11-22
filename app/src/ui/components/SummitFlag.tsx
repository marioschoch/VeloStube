import { useMemo, type CSSProperties } from 'react';

const CONFETTI = 16;

/**
 * Gipfel-Fähnli: a Swiss flag hoisted with a spring plus a short red/white confetti burst (MASTER.md,
 * "Playful moments"). Re-mount (change `key`) to play it again. Reduced motion hides the confetti in CSS.
 */
export function SummitFlag({ confetti = true }: { confetti?: boolean }) {
  const bits = useMemo(
    () =>
      Array.from({ length: confetti ? CONFETTI : 0 }, (_, i) => ({
        dx: Math.round(Math.random() * 160 - 80),
        dy: Math.round(Math.random() * 70 + 20),
        rot: Math.round(Math.random() * 540),
        white: i % 2 === 1,
      })),
    [confetti],
  );
  return (
    <span className="summit-flag" aria-hidden="true">
      <span className="pole" />
      <span className="flag" />
      {bits.map((b, i) => (
        <span
          key={i}
          className="confetti"
          style={
            {
              background: b.white ? '#ffffff' : 'var(--red)',
              '--dx': `${b.dx}px`,
              '--dy': `${b.dy}px`,
              '--rot': `${b.rot}deg`,
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}
