'use client';

import { IdCard } from 'lucide-react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { DEFAULT_USER_HEADERS, USER_HEADER_FIELDS, type UserHeaderField, type UserHeaders } from '@/lib/haproxy/user-headers';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

const FIELD_LABELS: Record<UserHeaderField, string> = {
  user: msgid('Benutzername'),
  email: msgid('E-Mail'),
  name: msgid('Name'),
  groups: msgid('Gruppen'),
};

/**
 * Ob das Ziel erfährt, wer angemeldet ist (`lib/haproxy/user-headers.ts`). Steht nur da, wo sich Besucher
 * mit ihrem Konto anmelden, und an einem Ziel, das die Kopfzeilen von früher noch entfernt.
 */
export default function UserHeadersSection({
  value,
  onChange,
  signIn,
}: {
  value: UserHeaders | null;
  onChange: (headers: UserHeaders | null) => void;
  /** Ob sich Besucher dieses Ziels gerade mit ihrem Konto anmelden. */
  signIn: boolean;
}) {
  const { t } = useT();
  return (
    <section className="form-section">
      <div className="extra-head">
        <span className="form-section-icon">
          <IdCard size={17} />
        </span>
        <div>
          <div className="form-label-row">
            <div className="form-section-title">{t('Benutzer an das Ziel weitergeben')}</div>
            <InfoHint
              text={t(
                'Die Anwendung bekommt mit jeder Anfrage, wer angemeldet ist, und braucht keine eigene Anmeldung. Sie muss das können, oft heißt es dort „Proxy-Authentifizierung“ oder „Trusted Header“. Als Benutzer kommt die E-Mail-Adresse an. Wer ohne Anmeldung durchkommt, kommt ohne diese Angaben an.'
              )}
            />
          </div>
          <div className="form-section-sub">
            {t(!value ? 'Das Ziel erfährt nicht, wer angemeldet ist.' : signIn ? 'Das Ziel erfährt, wer angemeldet ist.' : 'Ohne Anmeldung bekommt das Ziel keinen Benutzer.')}
          </div>
        </div>
        <label className="toggle-switch">
          <input
            type="checkbox"
            checked={value !== null}
            onChange={(event) => onChange(event.target.checked ? { ...DEFAULT_USER_HEADERS } : null)}
            aria-label={t('Benutzer an das Ziel weitergeben')}
          />
          <span className="toggle-slider" />
        </label>
      </div>
      {value && (
        <>
          <div className="alert alert-warning">
            {t('Das Ziel darf nur über Strix erreichbar sein. Wer es direkt aufruft, kann sich dort als jeder Benutzer ausgeben.')}
          </div>
          <div className="user-headers">
            {USER_HEADER_FIELDS.map((field) => (
              <label className="form-group" key={field}>
                <span className="form-label">{t(FIELD_LABELS[field])}</span>
                <input
                  className="form-input"
                  value={value[field] ?? ''}
                  onChange={(event) => onChange({ ...value, [field]: event.target.value.trim() || null })}
                  placeholder={t('Nicht weitergeben')}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            ))}
          </div>
          <span className="form-hint">{t('Die Namen der Kopfzeilen, wie die Anwendung sie erwartet.')}</span>
        </>
      )}
    </section>
  );
}
