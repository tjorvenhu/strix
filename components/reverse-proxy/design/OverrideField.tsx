'use client';

import { RotateCcw } from 'lucide-react';
import { useT } from '@/lib/i18n/react';

interface OverrideFieldProps {
  label: string;
  value: string | null | undefined;
  fallback: string;
  max: number;
  multiline?: boolean;
  onChange: (value: string | null) => void;
}

/**
 * Ein Text mit Vorgabe. Das Feld zeigt den Text, der gerade gilt. Wer genau die
 * Vorgabe eintippt, hat keinen eigenen Text, sondern die Vorgabe.
 */
export default function OverrideField({ label, value, fallback, max, multiline, onChange }: OverrideFieldProps) {
  const { t } = useT();
  const custom = value !== null && value !== undefined;
  const shown = custom ? value : fallback;
  const change = (next: string) => onChange(next === fallback ? null : next);

  return (
    <div className="form-group">
      <div className="form-label-row">
        <span className="form-label">{label}</span>
        {custom && <span className="badge-status badge-neutral">{t('Eigener Text')}</span>}
      </div>
      <div className="strix-design-field">
        {multiline ? (
          <textarea
            className="form-textarea"
            aria-label={label}
            rows={3}
            value={shown}
            maxLength={max}
            onChange={(event) => change(event.target.value)}
          />
        ) : (
          <input
            className="form-input"
            aria-label={label}
            value={shown}
            maxLength={max}
            onChange={(event) => change(event.target.value)}
          />
        )}
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          data-tooltip={t('Zurück auf den Text von Strix')}
          aria-label={t('{label}: zurück auf den Text von Strix', { label })}
          disabled={!custom}
          onClick={() => onChange(null)}
        >
          <RotateCcw size={16} />
        </button>
      </div>
    </div>
  );
}
