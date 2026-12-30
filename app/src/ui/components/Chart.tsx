import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';

export interface ChartSeries {
  label: string;
  values: (number | null)[];
  color: string;
  fill?: string;
  width?: number;
}

interface Props {
  x: number[];
  series: ChartSeries[];
  height?: number;
  /** Format x axis values as mm:ss / h:mm (seconds). */
  xIsSeconds?: boolean;
  yLabel?: string;
  testId?: string;
}

function fmtSec(v: number): string {
  const s = Math.round(v);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}` : `${m}'`;
}

/** Thin uPlot wrapper (dark theme). */
export function Chart({ x, series, height = 200, xIsSeconds = true, yLabel, testId }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The light theme's --muted and --rule; uPlot draws on canvas, so CSS variables can't be used directly.
    const axisStyle = {
      stroke: '#535a61',
      font: '13px "Commissioner Variable", system-ui, sans-serif',
      grid: { stroke: '#dde2e5', width: 1 },
      ticks: { stroke: '#dde2e5' },
    };
    const opts: uPlot.Options = {
      width: el.clientWidth || 600,
      height,
      legend: { show: false },
      cursor: { drag: { x: false, y: false } },
      scales: { x: { time: false } },
      axes: [
        { ...axisStyle, values: xIsSeconds ? (_u, vals) => vals.map(fmtSec) : undefined },
        { ...axisStyle, label: yLabel, size: 50 },
      ],
      series: [
        {},
        ...series.map((s) => ({
          label: s.label,
          stroke: s.color,
          width: s.width ?? 1.5,
          fill: s.fill,
          points: { show: false },
        })),
      ],
    };
    const data = [x, ...series.map((s) => s.values)] as uPlot.AlignedData;
    const plot = new uPlot(opts, data, el);
    const ro = new ResizeObserver(() => plot.setSize({ width: el.clientWidth, height }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      plot.destroy();
    };
  }, [x, series, height, xIsSeconds, yLabel]);

  return <div ref={ref} data-testid={testId} style={{ width: '100%' }} />;
}
