'use client';

import { BadgeCheck, Info } from 'lucide-react';
import Link from '@/ui/tool/Link';
import Select from '@/components/Select';
import { InfoHint } from '@/ui/primitives/InfoHint';
import Segmented from '@/ui/tool/Segmented';
import { CLIENT_CERT_HEADER, type ClientCert } from '@/lib/haproxy/client-cert';
import { useT } from '@/lib/i18n/react';

/**
 * Client-Zertifikate (mTLS) an einem Ziel, unter „Erweitert“. Hinterlegt wird die Zertifizierungsstelle an derselben
 * Stelle wie die, gegen die HAProxy Ziele prüft.
 */
export default function ClientCertSection({
  value,
  onChange,
  authorities,
  surface,
}: {
  value: ClientCert | null;
  onChange: (value: ClientCert | null) => void;
  /** Die Namen der hinterlegten Zertifizierungsstellen. */
  authorities: string[];
  /** Über dieses Ziel läuft Strix selbst: dort geht es nur freiwillig. */
  surface: boolean;
}) {
  const { t } = useT();
  // Eine gewählte, die es nicht mehr gibt, bleibt wählbar und sagt, was mit ihr ist.
  const names = value && value.ca && !authorities.includes(value.ca) ? [...authorities, value.ca] : authorities;
  const possible = authorities.length > 0 || value !== null;
  return (
    <section className="form-section">
      <div className="extra-head">
        <span className="form-section-icon">
          <BadgeCheck size={17} />
        </span>
        <div>
          <div className="form-label-row">
            <div className="form-section-title">{t('Client-Zertifikate')}</div>
            <InfoHint
              text={t(
                'Besucher weisen sich mit einem Zertifikat aus, das in ihrem Browser oder Gerät liegt (mTLS). Ausgestellt hat es Ihre eigene Zertifizierungsstelle. Das gilt für alle Domains dieses Ziels und zusätzlich zu einer Sperre unter „Zugriff“. Andere Ziele fragen weiter nicht danach.'
              )}
            />
          </div>
          <div className="form-section-sub">
            {t(!value ? 'Besucher brauchen kein eigenes Zertifikat.' : value.required ? 'Ohne gültiges Zertifikat kommt keine Verbindung zustande.' : 'HAProxy fragt nach einem Zertifikat und lässt auch ohne durch.')}
          </div>
        </div>
        <label className="toggle-switch">
          <input
            type="checkbox"
            checked={value !== null}
            disabled={!possible}
            onChange={(event) => onChange(event.target.checked ? { ca: authorities[0] ?? '', required: !surface, header: null } : null)}
            aria-label={t('Client-Zertifikate')}
          />
          <span className="toggle-slider" />
        </label>
      </div>

      {!possible && (
        <span className="form-hint">
          {t('Dafür braucht es eine eigene Zertifizierungsstelle.')}{' '}
          <Link href="/reverse-proxy/zertifikate?bereich=zertifizierungsstellen">{t('Zertifizierungsstelle hinterlegen')}</Link>
        </span>
      )}

      {value && (
        <>
          <div className="form-group">
            <label className="form-label">{t('Ausgestellt von')}</label>
            <Select
              value={value.ca}
              onChange={(ca) => onChange({ ...value, ca })}
              options={names.map((name) => ({ value: name, label: name, hint: authorities.includes(name) ? undefined : t('Nicht hinterlegt') }))}
            />
          </div>
          <div className="form-group">
            <div>
              <Segmented
                label={t('Client-Zertifikate')}
                value={value.required ? 'required' : 'optional'}
                options={[
                  { value: 'required', label: t('Pflicht'), disabled: surface && !value.required },
                  { value: 'optional', label: t('Freiwillig') },
                ]}
                onChange={(next) => onChange({ ...value, required: next === 'required' })}
              />
            </div>
            {surface && <span className="form-hint">{t('Über dieses Ziel läuft Strix selbst, deshalb nur freiwillig.')}</span>}
          </div>
          {value.required ? (
            <div className="alert alert-warning">
              {t('Wer noch kein Zertifikat hat, sieht nur eine Fehlermeldung seines Browsers. Auch Apps und Überwachungen brauchen eines.')}
            </div>
          ) : (
            <div className="form-note">
              <Info size={14} />
              <span>{t('Ein Browser mit mehreren Zertifikaten fragt jeden Besucher, welches er nehmen soll.')}</span>
            </div>
          )}
          <label className="form-group">
            <span className="form-label">
              {t('Kopfzeile mit dem Namen')}
              <InfoHint
                text={t(
                  'Das Ziel bekommt den Namen (CN) aus dem Zertifikat des Besuchers. Schickt ein Besucher selbst so eine Kopfzeile, entfernt Strix sie. Leer heißt: das Ziel bekommt ihn nicht.'
                )}
              />
            </span>
            <input
              className="form-input"
              value={value.header ?? ''}
              onChange={(event) => onChange({ ...value, header: event.target.value.trim() || null })}
              placeholder={CLIENT_CERT_HEADER}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          {value.header && (
            <div className="alert alert-warning">{t('Das Ziel darf nur über Strix erreichbar sein. Wer es direkt aufruft, kann sich dort jeden Namen geben.')}</div>
          )}
        </>
      )}
    </section>
  );
}
