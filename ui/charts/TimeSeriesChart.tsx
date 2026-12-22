"use client"

import type { ReactElement } from "react"
import dynamic from "next/dynamic"
import type { TimeSeriesChartProps } from "./TimeSeriesChartView"

export type { ChartReference, ChartSeries, TimeSeriesChartProps } from "./TimeSeriesChartView"

/**
 * Das Diagramm über eine Achse. Gezeichnet wird es in `TimeSeriesChartView.tsx`, und das kommt
 * erst, wenn eines gebraucht wird: recharts wiegt so viel wie der ganze Rest einer Seite. Ohne
 * die Trennung wartete die Übersicht darauf, bevor der erste Knopf reagiert.
 *
 * Bis dahin hält ein leerer Platz die Höhe, damit nichts verrutscht.
 */
const load = () => import("./TimeSeriesChartView")

const View = dynamic(load, {
  ssr: false,
  loading: () => <div className="viz-pending" aria-hidden="true" />,
}) as <T extends object>(props: TimeSeriesChartProps<T>) => ReactElement

export function TimeSeriesChart<T extends object>(props: TimeSeriesChartProps<T>): ReactElement {
  return (
    <div className="viz-slot" style={{ minHeight: props.height ?? 200 }}>
      <View {...props} />
    </div>
  )
}

export default TimeSeriesChart
