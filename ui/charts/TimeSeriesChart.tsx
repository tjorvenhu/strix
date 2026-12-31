"use client"

import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react"
import type { TimeSeriesChartProps } from "./TimeSeriesChartView"

/**
 * Das Diagramm über eine Achse. Gezeichnet wird es in `TimeSeriesChartView.tsx`, und das lädt für
 * sich: recharts wiegt so viel wie der ganze Rest einer Seite. Ohne die Trennung wartete die
 * Übersicht darauf, bevor der erste Knopf reagiert. Bis dahin hält ein leerer Platz die Höhe.
 *
 * Von Hand und nicht mit `next/dynamic`: React lässt einen Platzhalter aus `Suspense` mindestens
 * 300 ms stehen, und so lange fehlte das Diagramm auch dann, wenn es nach 20 ms da war.
 */
type View = <T extends object>(props: TimeSeriesChartProps<T>) => ReactElement

type State = { view: View } | { error: unknown } | null
let state: State = null
let loading = false
const listeners = new Set<() => void>()

function load(): void {
  if (loading || state) return
  loading = true
  const done = (next: State) => {
    loading = false
    state = next
    listeners.forEach((listener) => listener())
  }
  import("./TimeSeriesChartView").then(
    (module) => done({ view: module.default }),
    (error: unknown) => {
      done({ error })
      // Den Fehler zeigt die Fehlerseite. Ihr „Erneut versuchen“ soll wirklich neu laden.
      setTimeout(() => done(null), 0)
    }
  )
}

// Eine Seite mit Diagramm holt es neben ihren Daten, nicht erst nach ihnen.
if (typeof window !== "undefined") load()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Was noch zu zeichnen ist, das oberste Diagramm zuerst. */
const waiting: (() => void)[] = []
let drawing = false

function drawNext(): void {
  const draw = waiting.shift()
  drawing = draw !== undefined
  if (!draw) return
  draw()
  // Nach dem nächsten Bild: dazwischen kommen Klicks und Bewegungen dran.
  requestAnimationFrame(() => setTimeout(drawNext, 0))
}

/**
 * Ob dieses Diagramm an der Reihe ist. Eines kostet 20 bis 30 ms: fünf auf einmal hielten die Seite
 * beim Öffnen spürbar an.
 */
function useTurn(): boolean {
  const [turn, setTurn] = useState(false)
  useEffect(() => {
    const draw = () => setTurn(true)
    waiting.push(draw)
    if (!drawing) {
      drawing = true
      setTimeout(drawNext, 0)
    }
    return () => {
      const at = waiting.indexOf(draw)
      if (at >= 0) waiting.splice(at, 1)
    }
  }, [])
  return turn
}

export function TimeSeriesChart<T extends object>(props: TimeSeriesChartProps<T>): ReactElement {
  const current = useSyncExternalStore(subscribe, () => state, () => null)
  const turn = useTurn()
  useEffect(load, [])
  if (current && "error" in current) throw current.error
  return (
    <div className={props.grow ? "viz-slot is-growing" : "viz-slot"} style={{ minHeight: props.height ?? 200 }}>
      {current && turn ? <current.view {...props} /> : <div className="viz-pending" aria-hidden="true" />}
    </div>
  )
}
