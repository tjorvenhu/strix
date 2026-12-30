'use client';

import { Plus, X } from 'lucide-react';
import { useT } from '@/lib/i18n/react';

/** Eine Liste aus Textfeldern: Pfade oder Adressen, eine Zeile je Eintrag. Leere Zeilen fallen beim Speichern weg. */
export default function EntryList({
  values,
  onChange,
  placeholder,
  label,
  add,
  disabled = false,
  keepOne = true,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
  label: (index: number) => string;
  add: string;
  disabled?: boolean;
  /** Es bleibt immer ein Feld stehen, in das man tippen kann. Aus, wo die leere Liste der Normalfall ist. */
  keepOne?: boolean;
}) {
  const { t } = useT();
  return (
    <div className="form-list">
      {values.map((value, index) => (
        <div className="form-list-row" key={index}>
          <input
            className="form-input mono"
            value={value}
            placeholder={placeholder}
            aria-label={label(index + 1)}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => onChange(values.map((entry, i) => (i === index ? event.target.value : entry)))}
          />
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm"
            aria-label={t('Entfernen')}
            disabled={disabled}
            onClick={() => {
              const rest = values.filter((_, i) => i !== index);
              onChange(rest.length > 0 || !keepOne ? rest : ['']);
            }}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="btn btn-ghost btn-sm" disabled={disabled} onClick={() => onChange([...values, ''])}>
          <Plus size={14} />
          {add}
        </button>
      </div>
    </div>
  );
}
