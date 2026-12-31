'use client';

import { Ban, Gauge, Info, Plus, ShieldAlert, X } from 'lucide-react';
import Select from '@/components/Select';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { countryName } from '@/lib/country-flags';
import {
  PROTECTION_MARKER,
  RATE_LIMIT_DEFAULT,
  RATE_LIMIT_MAX,
  RATE_LIMIT_MIN,
  RATE_PERIODS,
  type AccessProtection,
  type RatePeriod,
} from '@/lib/haproxy/config';
import { formatCount, msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import type { CountryContext } from '@/lib/haproxy/country-context';
import CountryRulePick from './CountryRulePick';
import { countryDraft, countryRule, type CountryDraft } from './countryDraft';

/**
 * Der Zugriffsschutz auf „Reverse-Proxy → Einstellungen": gesperrte Adressen,
 * gesperrte Länder und die Ratenbegrenzung. Was in der Datei daraus wird,
 * steht bei `protectionLines` in `lib/haproxy/config.ts`.
 *
 * Geprüft wird hier nichts: die Route lehnt ab und sagt
 * warum, auch wenn eine Sperre die eigene Adresse träfe.
 */

/** Was das Formular hält. Die Zahl als Text, damit man sie leeren und neu
 *  tippen kann, ohne dass sofort eine 0 dasteht. */
export interface ProtectionDraft {
  blockedIps: string[];
  countries: CountryDraft;
  rateLimit: { requests: string; period: RatePeriod } | null;
}

export function protectionDraft(protection: AccessProtection): ProtectionDraft {
  return {
    // Eine leere Zeile am Ende, damit man tippen kann.
    blockedIps: protection.blockedIps.length > 0 ? [...protection.blockedIps] : [''],
    countries: countryDraft(protection),
    rateLimit: protection.rateLimit
      ? { requests: String(protection.rateLimit.requests), period: protection.rateLimit.period }
      : null,
  };
}

/** Für die Route. Leere Zeilen fallen dort weg. */
export function protectionPayload(draft: ProtectionDraft) {
  return {
    blockedIps: draft.blockedIps,
    ...countryRule(draft.countries),
    rateLimit: draft.rateLimit
      ? { requests: Number(draft.rateLimit.requests.trim()), period: draft.rateLimit.period }
      : null,
  };
}

const PERIOD_LABELS: Record<RatePeriod, string> = {
  '10s': msgid('10 Sekunden'),
  '1m': msgid('1 Minute'),
  '10m': msgid('10 Minuten'),
};

export default function ProtectionSection({
  value,
  onChange,
  context,
}: {
  /** `null`: der Block steht von Hand geändert in der Datei. */
  value: ProtectionDraft | null;
  onChange: (next: ProtectionDraft) => void;
  context: CountryContext | null;
}) {
  const { t, rich, locale } = useT();

  if (!value) {
    return (
      <div className="alert alert-warning">
        <span>
          {rich(
            'Dieser Schutz wurde von Hand geändert. Er wirkt weiter, lässt sich hier aber nicht bearbeiten.',
            { marker: <code>{PROTECTION_MARKER}</code> }
          )}
        </span>
      </div>
    );
  }

  const client = context?.client ?? null;
  const clientKnown = client && client.ip !== 'unknown';

  return (
    <div className="form-columns">
      <section className="form-section">
        <div className="form-section-head">
          <span className="form-section-icon">
            <Ban size={17} />
          </span>
          <div>
            <div className="form-section-title">{t('Gesperrte Adressen')}</div>
            <div className="form-section-sub">
              {t('IPs oder Netze, die kein Ziel erreichen.')}
            </div>
          </div>
        </div>

        <div className="form-list">
          {value.blockedIps.map((ip, index) => (
            <div className="form-list-row" key={index}>
              <input
                className="form-input"
                value={ip}
                onChange={(e) =>
                  onChange({
                    ...value,
                    blockedIps: value.blockedIps.map((a, i) => (i === index ? e.target.value : a)),
                  })
                }
                placeholder={t('203.0.113.7 oder 10.0.0.0/8')}
                autoComplete="off"
              />
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                data-tooltip={t('Zeile entfernen')}
                aria-label={t('Zeile entfernen')}
                disabled={value.blockedIps.length === 1 && ip === ''}
                onClick={() => {
                  const rest = value.blockedIps.filter((_, i) => i !== index);
                  onChange({ ...value, blockedIps: rest.length > 0 ? rest : [''] });
                }}
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </div>
        <div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onChange({ ...value, blockedIps: [...value.blockedIps, ''] })}
          >
            <Plus size={14} />
            {t('Adresse hinzufügen')}
          </button>
        </div>
      </section>

      <CountryRulePick
        value={value.countries}
        onChange={(countries) => onChange({ ...value, countries })}
        context={context}
        text={t(value.countries.mode === 'allow' ? 'Besucher aus anderen Ländern bekommen 403.' : 'Besucher aus diesen Ländern bekommen 403.')}
        note={t('Das gilt für jedes Ziel. Weitere Regeln stehen am Ziel.')}
      />

      <section className="form-section">
        <div className="form-subsection-head">
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <span className="form-section-icon">
              <Gauge size={17} />
            </span>
            <div>
              <div className="form-section-title">{t('Ratenbegrenzung')}</div>
              <div className="form-section-sub">
                {t('Zu viele Anfragen von einer Adresse bekommen 429.')}
              </div>
            </div>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={value.rateLimit !== null}
              onChange={(e) => {
                const on = e.target.checked;
                onChange({
                  ...value,
                  rateLimit: on
                    ? { requests: String(RATE_LIMIT_DEFAULT.requests), period: RATE_LIMIT_DEFAULT.period }
                    : null,
                });
              }}
              aria-label={t('Ratenbegrenzung')}
            />
            <span className="toggle-slider" />
          </label>
        </div>

        {value.rateLimit && (
          <div className="form-row">
            <div className="form-group">
              <div className="form-label-row">
                <label className="form-label">{t('Anfragen je Adresse')}</label>
                <InfoHint
                  text={t(
                    'Eine Seite lädt beim ersten Aufruf oft hundert Dateien und mehr, und mehrere Menschen hinter einem Anschluss teilen sich eine Adresse.'
                  )}
                />
              </div>
              <input
                className="form-input"
                inputMode="numeric"
                value={value.rateLimit.requests}
                onChange={(e) =>
                  onChange({ ...value, rateLimit: { ...value.rateLimit!, requests: e.target.value } })
                }
                autoComplete="off"
              />
              <span className="form-hint">
                {t('{min} bis {max}', {
                  min: formatCount(locale, RATE_LIMIT_MIN),
                  max: formatCount(locale, RATE_LIMIT_MAX),
                })}
              </span>
            </div>
            <div className="form-group">
              <label className="form-label">{t('Zeitraum')}</label>
              <Select<RatePeriod>
                value={value.rateLimit.period}
                onChange={(period) => onChange({ ...value, rateLimit: { ...value.rateLimit!, period } })}
                options={RATE_PERIODS.map((period) => ({ value: period, label: t(PERIOD_LABELS[period]) }))}
              />
            </div>
          </div>
        )}

        {value.rateLimit && (
          <div className="form-note">
            <Info size={14} />
            <span>{t('Die Grenze gilt auch für diese Oberfläche.')}</span>
          </div>
        )}

        <div className="form-note">
          <ShieldAlert size={14} />
          <span>
            {clientKnown
              ? client.country
                ? t('Gilt für alle Websites. Ihre Adresse ist {ip} ({country}), sich selbst können Sie nicht aussperren.', {
                    ip: client.ip,
                    country: countryName(client.country, locale),
                  })
                : t('Gilt für alle Websites. Ihre Adresse ist {ip}, sich selbst können Sie nicht aussperren.', {
                    ip: client.ip,
                  })
              : t('Gilt für alle Websites. Sich selbst können Sie nicht aussperren.')}
          </span>
        </div>
      </section>
    </div>
  );
}
