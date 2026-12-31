'use client';

import { memo } from 'react';
import { TimeSeriesChart } from '@/ui/charts/TimeSeriesChart';
import { VIZ_COLORS } from '@/lib/systems/series';
import type { ChartPoint, ChartSeries } from '@/lib/systems/series';

/**
 * Das Diagramm der Statistik. Form, Tooltip, Legende und Palette stehen in
 * `ui/charts/TimeSeriesChart.tsx`; hier stehen nur die Vorgaben der Statistik
 * (Zeitachse über `t`), damit die Aufrufer gleich bleiben.
 *
 * Memoisiert: die Seiten darum rendern mit jeder Uhr und jeder Abfrage neu, und
 * ein Diagramm ist teuer. `format` und `series` müssen deshalb stabil sein, Modulkonstanten
 * oder `useMemo`, nie ein Pfeil im JSX.
 */

interface MetricChartProps {
  data: ChartPoint[];
  series: ChartSeries[];
  /** Wie ein Wert im Tooltip und an der Achse steht. */
  format: (value: number) => string;
  /** Breite des dargestellten Zeitraums, entscheidet über das Achsenformat. */
  rangeMs: number;
  /**
   * Fläche unter jeder Linie, ungestapelt: je Reihe ein Verlauf, der nach unten
   * ausläuft und mit mehr Reihen blasser wird (`TimeSeriesChart`). Geht deshalb
   * auch bei mehreren Reihen.
   */
  area?: boolean;
  /** Anzahlen: nur ganze Zahlen an der Achse. Sonst steht bei kleinen Werten „1, 1, 2, 2" da. */
  integers?: boolean;
  height?: number;
  /** Füllt die Karte, `height` ist dann die Mindesthöhe. */
  grow?: boolean;
  /** Ein Klick auf eine Zeile des festgehaltenen Tooltips: der Zeitpunkt in ms und der Schlüssel der Reihe. */
  onInspect?: (at: number, key: string) => void;
}

function MetricChart({
  data,
  series,
  format,
  rangeMs,
  area = false,
  integers = false,
  height = 190,
  grow = false,
  onInspect,
}: MetricChartProps) {
  // Eine Reihe allein steht im Akzent, wie überall. Die Seiten geben ihr aus
  // Gewohnheit den ersten Platz der Palette mit.
  const shown =
    series.length === 1 && series[0]?.color === VIZ_COLORS[0]
      ? [{ ...series[0], color: undefined }]
      : series;

  return (
    <TimeSeriesChart
      data={data}
      series={shown}
      x="t"
      xType="time"
      rangeMs={rangeMs}
      format={format}
      variant={area ? 'area' : 'line'}
      integers={integers}
      height={height}
      grow={grow}
      dots={false}
      onInspect={onInspect ? (row, key) => onInspect(row.t, key) : undefined}
    />
  );
}

export default memo(MetricChart);

export { ChartCard } from '@/ui/charts/ChartCard';
