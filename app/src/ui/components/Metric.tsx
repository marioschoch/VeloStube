interface MetricProps {
  label: string;
  value: string | number;
  unit?: string;
  size?: 'sm' | 'md' | 'xl';
  className?: string;
  testId?: string;
}

/** Big number tile, readable from 2–3 m (SPEC §14.2). */
export function Metric({ label, value, unit, size = 'md', className = '', testId }: MetricProps) {
  return (
    <div className={`metric ${size === 'md' ? '' : size} ${className}`} data-testid={testId}>
      <span className="label">{label}</span>
      <span>
        <span className="value">{value}</span>
        {unit && <span className="unit">{unit}</span>}
      </span>
    </div>
  );
}
