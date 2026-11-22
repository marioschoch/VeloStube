import type { CSSProperties } from 'react';

/** Small SVG icons (2 px stroke to match Barlow; decorative → aria-hidden). */

interface IconProps {
  className?: string;
  style?: CSSProperties;
}

export function HeartIcon({ className = '', style }: IconProps) {
  return (
    <svg className={`hud-icon heart ${className}`} style={style} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M12 21s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 6-8 11-8 11z" />
    </svg>
  );
}

export function CrankIcon({ className = '', style }: IconProps) {
  return (
    <svg
      className={`hud-icon crank ${className}`}
      style={style}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6" />
      <path d="M8 8l4-3" />
    </svg>
  );
}

export function BellIcon({ className = '' }: IconProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 4h10l2 12H5z" />
      <circle cx="12" cy="19" r="2" fill="currentColor" />
    </svg>
  );
}

export function SkipIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M2.5 3v10l8-5z" />
      <rect x="11" y="3" width="2.5" height="10" rx="0.5" />
    </svg>
  );
}

export function PlayIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M4 2.5v11l9-5.5z" />
    </svg>
  );
}
