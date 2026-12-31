'use client';

import type { ReactNode } from 'react';

/**
 * Card primitive for entity lists (targets, zones, tokens, users ...).
 *
 * Assembled inline per page, the same grid wrapper, icon tile and action row
 * get copy-pasted from file to file, and copies of a look drift. This is the
 * same reason Select exists, so the classes live in `css/tool-vocabulary.css`
 * and the assembly lives here.
 *
 * `actions` is a ReactNode, not a list of descriptors: pages need spinners on a
 * busy button, conditional buttons and the odd toggle switch in that row. The
 * part worth pinning down is the styling, not the buttons.
 */

interface EntityCardProps {
  /** lucide icon, size 17 to match the 34px tile. */
  icon: ReactNode;
  name: ReactNode;
  /** Secondary line under the name. */
  subtitle?: ReactNode;
  /** Top right, next to the name. Usually a .badge-status. */
  badge?: ReactNode;
  /** Fields, tags, whatever the entity needs. */
  children?: ReactNode;
  /** Buttons for the footer row. Omit for a card without actions. */
  actions?: ReactNode;
}

export default function EntityCard({
  icon,
  name,
  subtitle,
  badge,
  children,
  actions,
}: EntityCardProps) {
  return (
    <div className="entity-card">
      <div className="entity-card-head">
        <span className="entity-card-icon">{icon}</span>
        {/* Eigene Zeile für Überschrift und Marke: wird es eng, rutscht die
            Marke unter den Namen, statt ihn auf Wortbreite zusammenzudrücken. */}
        <div className="entity-card-title">
          <span className="entity-card-heading">
            <span className="entity-card-name">{name}</span>
            {subtitle && <span className="entity-card-subtitle">{subtitle}</span>}
          </span>
          {badge}
        </div>
      </div>
      {children && <div className="entity-card-body">{children}</div>}
      {actions && <div className="entity-card-actions">{actions}</div>}
    </div>
  );
}

const GRID_CLASS = {
  regular: 'entity-grid',
  compact: 'entity-grid is-compact',
  three: 'entity-grid is-three',
} as const;

/** Das Raster der Karten. Jede Reihe ist so hoch wie ihre höchste Karte. */
export function EntityGrid({
  children,
  size = 'regular',
}: {
  children: ReactNode;
  /** `compact`: schmalere Spalten, mehr Karten je Reihe (die Karten der Ziele). `three`: genau
   *  drei Karten, nebeneinander oder untereinander, nie zwei und eine. */
  size?: 'regular' | 'compact' | 'three';
}) {
  return <div className={GRID_CLASS[size]}>{children}</div>;
}

/** A labelled value inside a card. Long values wrap; use `mono` for paths and IDs. */
export function EntityField({
  label,
  children,
  mono = false,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="entity-card-field">
      <span className="entity-card-label">{label}</span>
      <span className={mono ? 'entity-card-mono' : 'entity-card-value'}>{children}</span>
    </div>
  );
}
