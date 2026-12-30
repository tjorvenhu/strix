'use client';

import { Search, X } from 'lucide-react';
import { useT } from '@/lib/i18n/react';

/** Das Suchfeld über einer Liste, mit Lupe und einem Knopf zum Leeren. */
export default function SearchField({
  value,
  onChange,
  placeholder,
  label = placeholder,
  maxLength = 200,
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  /** Name für Vorlesegeräte, wenn der Platzhalter ihn nicht hergibt. */
  label?: string;
  maxLength?: number;
  className?: string;
}) {
  const { t } = useT();
  return (
    <div className={className ? `page-search ${className}` : 'page-search'}>
      <Search size={16} aria-hidden="true" />
      <input
        className="form-input"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        maxLength={maxLength}
        autoComplete="off"
        spellCheck={false}
      />
      {value && (
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm"
          data-tooltip={t('Suche leeren')}
          aria-label={t('Suche leeren')}
          onClick={() => onChange('')}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}
