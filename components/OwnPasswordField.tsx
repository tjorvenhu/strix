'use client';

import { useT } from '@/lib/i18n/react';

/** „Ihr Passwort“: was `requireOwnPassword` auf dem Server verlangt. */
export default function OwnPasswordField({
  id,
  value,
  onChange,
  hint,
  disabled,
  autoFocus,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** Warum es gefragt wird, schon übersetzt. */
  hint?: string;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const { t } = useT();
  return (
    <div className="form-group">
      <label className="form-label" htmlFor={id}>{t('Ihr Passwort')}</label>
      <input
        id={id}
        className="form-input"
        type="password"
        required
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="current-password"
        autoFocus={autoFocus}
      />
      {hint && <p className="form-hint">{hint}</p>}
    </div>
  );
}
