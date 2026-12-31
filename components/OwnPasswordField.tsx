'use client';

import { LogIn } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useT } from '@/lib/i18n/react';

/** Ob sich abschicken lässt, was das eigene Passwort verlangt. Wer keines hat, muss auch keins eintragen. */
export function useOwnPasswordGiven(value: string): boolean {
  return Boolean(useApp().session.signsInWith) || value !== '';
}

/**
 * „Ihr Passwort“: was `requireOwnPassword` auf dem Server verlangt. Wer keines hat, weil er sich über
 * einen Anbieter anmeldet, bekommt hier den Weg zu einer frischen Anmeldung.
 */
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
  const { signsInWith } = useApp().session;

  if (signsInWith) {
    const again = new URLSearchParams({ anbieter: signsInWith, frisch: '1', weiter: `${window.location.pathname}${window.location.search}` });
    return (
      <div className="alert alert-info">
        <LogIn size={16} />
        <span>
          {hint && <>{hint} </>}
          {t('Ihre Anmeldung darf dafür höchstens 15 Minuten her sein.')} <a href={`/api/auth/oidc/start?${again}`}>{t('Neu anmelden')}</a>
        </span>
      </div>
    );
  }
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
