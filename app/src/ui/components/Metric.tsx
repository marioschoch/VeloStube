import type { ReactNode } from 'react';

interface MetricProps {
  label: string;
  value: string | number;
  unit?: string;
  size?: 'sm' | 'md' | 'xl';
  className?: string;
  /** Extra class on the value (e.g. `final` for the last seconds of an interval). */
  valueClassName?: string;
  /** Small live icon before the label (heart, crank). */
  icon?: ReactNode;
  /** Rendered under the value (e.g. zone badge + W/kg). */
  children?: ReactNode;
  testId?: string;
}

/** Big number tile, readable from 2–3 m (SPEC §14.2): uppercase label, condensed value, muted unit. */
export function Metric({
  label,
  value,
  unit,
  size = 'md',
  className = '',
  valueClassName = '',
  icon,
  children,
  testId,
}: MetricProps) {
  return (
    <div className={`metric ${size === 'md' ? '' : size} ${className}`} data-testid={testId}>
      <span className="label">
        {icon}
        {label}
      </span>
      <span>
        <span className={`value ${valueClassName}`}>{value}</span>
        {unit && <span className="unit">{unit}</span>}
      </span>
      {children}
    </div>
  );
}
