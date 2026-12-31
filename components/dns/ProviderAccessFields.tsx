'use client';

import { ExternalLink, Info } from 'lucide-react';
import CredentialFields from './CredentialFields';
import type { DnsProviderInfo } from '@/lib/dns/provider-info';
import { useT } from '@/lib/i18n/react';

/** Ob jedes Pflichtfeld etwas trägt. Was darin stehen darf, prüft `validateDnsCredentials`. */
export function accessFilled(info: DnsProviderInfo, given: Record<string, string>): boolean {
  return info.fields.every((field) => !field.required || (given[field.name] ?? '').trim() !== '');
}

/**
 * Der Zugang zu einem Anbieter: seine Felder, der Link dorthin, wo er entsteht, und ob ihn schon
 * jemand an einem echten Konto erprobt hat. Dieselben Zeilen im Assistenten, unter „DNS“ und bei
 * den Zugangsdaten für Zertifikate.
 */
export default function ProviderAccessFields({
  info,
  values,
  onChange,
  skin,
  idPrefix,
  disabled,
}: {
  info: DnsProviderInfo;
  values: Record<string, string>;
  onChange: (name: string, value: string) => void;
  skin: 'form' | 'auth';
  idPrefix: string;
  disabled?: boolean;
}) {
  const { t } = useT();
  const fields = (
    <CredentialFields fields={info.fields} values={values} onChange={onChange} skin={skin} idPrefix={idPrefix} disabled={disabled} />
  );
  return (
    <>
      {skin === 'auth' ? <div className="strix-setup-pair">{fields}</div> : fields}
      {info.consoleUrl && (
        <p className="form-hint">
          <a href={info.consoleUrl} target="_blank" rel="noreferrer">
            {info.form
              ? t('Zugang bei {provider} anlegen', { provider: info.label })
              : t('Token bei {provider} anlegen', { provider: info.label })}{' '}
            <ExternalLink size={12} />
          </a>
        </p>
      )}
      {info.untested && (
        <div className="form-note">
          <Info size={14} />
          <span>{t('{provider} ist noch an keinem echten Konto erprobt.', { provider: info.label })}</span>
        </div>
      )}
    </>
  );
}
