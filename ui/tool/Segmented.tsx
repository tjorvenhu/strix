'use client';

import type { ReactNode } from 'react';

export interface SegmentOption<T> {
  value: T;
  /** Schon übersetzt. Mit `iconOnly` steht er im Tooltip. */
  label: string;
  icon?: ReactNode;
  iconOnly?: boolean;
  disabled?: boolean;
}

/** Eine Wahl aus wenigen kurzen Möglichkeiten, die sofort wirkt. Mehr als vier: `Select`. */
export default function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  /** Was gewählt wird, für Vorlesegeräte. */
  label: string;
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (next: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'active' : ''}
          aria-pressed={option.value === value}
          aria-label={option.iconOnly ? option.label : undefined}
          data-tooltip={option.iconOnly ? option.label : undefined}
          disabled={option.disabled}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          {!option.iconOnly && option.label}
        </button>
      ))}
    </div>
  );
}
