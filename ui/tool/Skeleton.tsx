'use client';

import type { ReactNode } from 'react';
import { EntityGrid } from './EntityCard';

/**
 * Platzhalter für Inhalt, der noch geladen wird. Klassen: `ui/css/skeleton.css`.
 *
 * Ein Platzhalter hat die Form dessen, was gleich dasteht: eine Tabelle ist eine Tabelle, ein
 * Diagramm ein Diagramm. Dann springt beim Eintreffen der Daten nichts. Gibt es für einen Inhalt
 * noch keine Form, kommt sie hierher und nicht in die Seite. Was ohne Daten schon feststeht
 * (Titel, Reiter, Filter), steht echt da.
 *
 * Kein Platzhalter zeigt einen erratenen Wert: ein grauer Balken behauptet nichts und wird deshalb
 * auch nicht korrigiert. Kommt die Antwort sofort, ist gar keiner zu sehen (140 ms Verzug).
 */

interface SkeletonProps {
  /** Zahl = Pixel, String = beliebige CSS-Breite (`'40%'`). */
  width?: number | string;
  height?: number | string;
  radius?: number | string;
}

/** Ein einzelner Balken. `span`, damit er auch in einer Überschrift stehen darf. */
export default function Skeleton({ width, height, radius }: SkeletonProps) {
  return <span className="skeleton" style={{ display: 'block', width, height, borderRadius: radius }} />;
}

const times = (count: number, render: (index: number) => ReactNode) => Array.from({ length: count }, (_, index) => render(index));
/** Verschieden lang, sonst sieht es aus wie ein Gitter und nicht wie Text. */
const WIDTHS = ['62%', '48%', '70%', '55%', '44%', '66%'];
const wide = (index: number) => WIDTHS[index % WIDTHS.length];

/** Der Platz eines Knopfs, der erst mit den Daten kommt. */
export function SkeletonButton({ width = 129 }: { width?: number }) {
  return <Skeleton width={width} height="var(--control-height)" radius="var(--radius)" />;
}

/** Karten einer Sammlung (`EntityCard`): Symbol, Name, zwei Zeilen, Knöpfe. */
export function SkeletonCards({ count = 3, actions = 3, size }: { count?: number; actions?: number; size?: 'three' | 'compact' }) {
  return (
    <div aria-busy="true">
      <EntityGrid size={size}>
        {times(count, (index) => (
          <div key={index} className="card skeleton-entity">
            <div className="skeleton-line">
              <Skeleton width={34} height={34} radius="var(--radius)" />
              <div className="skeleton-text">
                <Skeleton width="55%" height={14} />
                <Skeleton width="35%" height={11} />
              </div>
            </div>
            <Skeleton width="80%" height={11} />
            <Skeleton width="65%" height={11} />
            {actions > 0 && (
              <div className="skeleton-line">
                {times(actions, (button) => (
                  <Skeleton key={button} width={30} height={30} radius="var(--radius)" />
                ))}
              </div>
            )}
          </div>
        ))}
      </EntityGrid>
    </div>
  );
}

/** Zeilen einer Liste: in einer Karte ohne eigenen Rahmen, sonst mit. */
export function SkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <div className="skeleton-list" aria-busy="true">
      {times(count, (index) => (
        <div key={index} className="skeleton-line">
          <div className="skeleton-text">
            <Skeleton width={wide(index)} height={14} />
            <Skeleton width={wide(index + 3)} height={11} />
          </div>
          <Skeleton width={84} height={22} radius="var(--radius-sm)" />
        </div>
      ))}
    </div>
  );
}

/** Eine Tabelle mit Kopf. `search`: darüber die Zeile mit dem Suchfeld. */
export function SkeletonTable({ columns = 5, rows = 8, search = false }: { columns?: number; rows?: number; search?: boolean }) {
  return (
    <div className="table-wrap skeleton-table" aria-busy="true">
      {search && (
        <div className="skeleton-table__tools">
          <Skeleton width={288} height="var(--control-height)" radius="var(--radius-input)" />
        </div>
      )}
      {times(rows + 1, (row) => (
        <div key={row} className={`skeleton-table__row${row === 0 ? ' is-head' : ''}`}>
          {times(columns, (column) => (
            <span key={column}>
              <Skeleton width={wide(row === 0 ? column : row + column * 2)} height={row === 0 ? 10 : 13} />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Kennzahlen (`.kpi`). `live`: mit der Verlaufslinie darunter, wie `LiveTraffic`. */
export function SkeletonKpis({ count = 4, live = false }: { count?: number; live?: boolean }) {
  const six = live || count === 6;
  const grid = (
    <div className={six ? 'kpi-six-grid' : 'kpi-grid sys-block'} aria-busy="true">
      {times(count, (index) => (
        <div key={index} className={`kpi skeleton-kpi${live ? ' is-live' : ''}`}>
          <Skeleton width={wide(index)} height={11} />
          <Skeleton width={64} height={22} />
        </div>
      ))}
    </div>
  );
  // Sechs Kacheln richten sich nach der Breite ihrer Hülle.
  if (live) return <div className="live-kpis">{grid}</div>;
  return six ? <div className="kpis-six sys-block">{grid}</div> : grid;
}

const BARS = [38, 52, 44, 63, 58, 74, 66, 82, 71, 90, 78, 60, 68, 49, 57, 40];

/** Ein Diagramm in seiner Karte. */
export function SkeletonChart() {
  return (
    <div className="card skeleton-chart" aria-busy="true">
      <Skeleton width="34%" height={14} />
      <Skeleton width="22%" height={11} />
      <div className="skeleton-chart__bars">
        {BARS.map((height, index) => (
          <Skeleton key={index} height={`${height}%`} radius="4px 4px 0 0" />
        ))}
      </div>
    </div>
  );
}

/** Eine Karte mit Titel, Satz und Feldern. */
export function SkeletonForm({ fields = 2 }: { fields?: number }) {
  return (
    <div className="card skeleton-form" aria-busy="true">
      <div className="skeleton-text">
        <Skeleton width={180} height={15} />
        <Skeleton width="38%" height={11} />
      </div>
      <div className="skeleton-form__fields">
        {times(fields, (index) => (
          <div key={index} className="skeleton-text">
            <Skeleton width={96} height={11} />
            <Skeleton height="var(--control-height)" radius="var(--radius-input)" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Der Inhalt einer Seite aus Karten mit Feldern, unter dem echten Seitenkopf. */
export function SkeletonDetail() {
  return (
    <div className="strix-stack">
      <SkeletonForm fields={2} />
      <SkeletonForm fields={4} />
    </div>
  );
}
