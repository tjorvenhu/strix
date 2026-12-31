'use client';

import { useCallback, useEffect, useState } from 'react';
import { Globe2, Info, ShieldAlert, X } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import CountryFlag from '@/components/CountryFlag';
import Select from '@/components/Select';
import { countryName } from '@/lib/country-flags';
import { refusesAddress } from '@/lib/haproxy/countries';
import type { CountryContext } from '@/lib/haproxy/country-context';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import Link from '@/ui/tool/Link';
import Segmented from '@/ui/tool/Segmented';
import { countryRule, type CountryDraft } from './countryDraft';

/** Die Länder zur Auswahl, erst wenn jemand sie braucht. `null`: noch nicht da. */
export function useCountryContext(wanted: boolean): { context: CountryContext | null; failed: boolean; retry: () => void } {
  const { apiFetch } = useApp();
  const [context, setContext] = useState<CountryContext | null>(null);
  const [failed, setFailed] = useState(false);
  const missing = wanted && context === null && !failed;
  useEffect(() => {
    if (!missing) return;
    let live = true;
    apiFetch('/api/haproxy/countries')
      .then((res) => res.json())
      .then((body) => {
        if (!body.success) throw new Error(body.error);
        if (live) setContext(body.data as CountryContext);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [apiFetch, missing]);
  return { context, failed, retry: useCallback(() => setFailed(false), []) };
}

/**
 * Länder sperren oder nur bestimmte zulassen. Für alle Ziele, an einem Ziel und an einer
 * TCP-Weiterleitung derselbe Abschnitt: was gilt, steht in `lib/haproxy/countries.ts`.
 */
export default function CountryRulePick({
  value,
  onChange,
  context,
  failed = false,
  onRetry,
  text,
  note,
}: {
  value: CountryDraft;
  onChange: (next: CountryDraft) => void;
  context: CountryContext | null;
  failed?: boolean;
  onRetry?: () => void;
  /** Was mit denen geschieht, die nicht durchkommen. */
  text: string;
  /** Ein Satz, der nur an dieser Stelle gilt. */
  note?: string;
}) {
  const { t, rich, locale } = useT();
  const { mode, codes } = value;
  const name = (code: string) => countryName(code, locale);
  const sorted = [...codes].sort((a, b) => name(a).localeCompare(name(b), locale));
  const client = context?.client ?? null;
  const ownRefused = client !== null && codes.length > 0 && refusesAddress(countryRule(value), client.ip, client.country);

  return (
    <section className="form-section">
      <div className="form-section-head">
        <span className="form-section-icon">
          <Globe2 size={17} />
        </span>
        <div>
          <div className="form-label-row">
            <div className="form-section-title">{t('Länder')}</div>
            <InfoHint
              text={t(
                'Das Land ergibt sich aus der Adresse des Besuchers. Wer über ein VPN kommt, zählt zu dessen Land. Die Prüfung für Zertifikate unter /.well-known/acme-challenge/ kommt immer durch: sie kommt aus wechselnden Ländern.'
              )}
            />
          </div>
          <div className="form-section-sub">{mode === 'all' ? t('Besucher kommen aus jedem Land durch.') : text}</div>
        </div>
      </div>

      <div className="form-group">
        <div>
          <Segmented
            label={t('Länder')}
            value={mode}
            options={[
              { value: 'all', label: t('Alle') },
              { value: 'block', label: t('Diese sperren') },
              { value: 'allow', label: t('Nur diese zulassen') },
            ]}
            onChange={(next) => onChange({ mode: next, codes: next === 'all' ? [] : codes })}
          />
        </div>
      </div>

      {mode !== 'all' && (
        <>
          {/* Chips, die umbrechen, statt einer Zeile je Land: mit zwanzig
              Ländern wäre die Liste sonst länger als der Rest des Formulars. */}
          {codes.length === 0 ? (
            <div className="form-list-empty">{t('Noch kein Land gewählt. So kommt jeder durch.')}</div>
          ) : (
            <div className="entity-card-tags">
              {sorted.map((code) => (
                <span className="entity-card-tag strix-country-chip" key={code} data-tooltip={code}>
                  <CountryFlag code={code} />
                  <span>{name(code)}</span>
                  <button
                    type="button"
                    className="strix-chip-remove"
                    aria-label={t('{country} entfernen', { country: name(code) })}
                    onClick={() => onChange({ mode, codes: codes.filter((entry) => entry !== code) })}
                  >
                    <X size={13} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {failed ? (
            <div className="alert alert-danger strix-flag">
              <span className="strix-flag-body">{t('Die Länder ließen sich nicht laden.')}</span>
              <div className="strix-flag-actions">
                <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
                  {t('Erneut versuchen')}
                </button>
              </div>
            </div>
          ) : context && context.countries.length === 0 ? (
            <div className="alert alert-warning">
              <span>
                {rich('Ohne Länder-Tabelle geht keine Regel nach Land. Holen lässt sie sich unter {page}.', {
                  page: <Link href="/besucher?bereich=listen">{t('Listen und Tabellen')}</Link>,
                })}
              </span>
            </div>
          ) : (
            <Select<string>
              value={null}
              disabled={!context}
              onChange={(code) => onChange({ mode, codes: [...codes, code].sort() })}
              options={(context?.countries ?? [])
                .filter((code) => !codes.includes(code))
                .map((code) => ({ value: code, label: name(code), hint: code, icon: <CountryFlag code={code} /> }))
                .sort((a, b) => a.label.localeCompare(b.label, locale))}
              placeholder={t(context ? 'Land hinzufügen' : 'Länder werden geladen…')}
              searchable
              searchPlaceholder={t('Land suchen')}
            />
          )}

          <div className="form-note">
            <Info size={14} />
            <span>
              {t(
                mode === 'allow'
                  ? 'Private Adressen kommen immer durch, öffentliche ohne bekanntes Land nicht.'
                  : 'Private Adressen und solche ohne bekanntes Land kommen durch.'
              )}
              {note && ` ${note}`}
            </span>
          </div>
          {ownRefused && client && (
            <div className="alert alert-warning">
              <ShieldAlert size={16} />
              <span>
                {client.country
                  ? t('Ihre eigene Adresse {ip} ({country}) käme damit nicht durch.', { ip: client.ip, country: name(client.country) })
                  : t('Ihre eigene Adresse {ip} käme damit nicht durch: zu ihr ist kein Land bekannt.', { ip: client.ip })}
              </span>
            </div>
          )}
        </>
      )}
    </section>
  );
}
