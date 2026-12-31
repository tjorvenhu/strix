'use client';

import type { ReactNode } from 'react';

/** Eine Zeile mit Schalter: links Name und Hinweis, rechts der Schalter. */
export default function SwitchRow({
  label,
  hint,
  note,
  checked,
  disabled,
  onChange,
}: {
  label: ReactNode;
  hint?: ReactNode;
  /** Eigene Zeilen darunter, etwa ein Stand oder ein Fehler. */
  note?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="strix-switch-row">
      <span className="strix-switch-text">
        <span className="form-label">{label}</span>
        {hint && <span className="form-hint">{hint}</span>}
        {note}
      </span>
      <span className="toggle-switch">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
        <span className="toggle-slider" />
      </span>
    </label>
  );
}
