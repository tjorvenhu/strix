'use client';

import { Globe, Plus, X } from 'lucide-react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { STREAM_NAME_MAX } from '@/lib/haproxy/streams';
import { useT } from '@/lib/i18n/react';
import DomainInput, { useZoneNames } from './DomainInput';

/** Der erste Schritt, wenn TLS durchgereicht wird: Domains statt eines Ports. */
export default function PassthroughSection({
  name,
  onName,
  domains,
  onDomains,
  editingId,
  dns,
  onDns,
}: {
  name: string;
  onName: (name: string) => void;
  domains: string[];
  onDomains: (domains: string[]) => void;
  editingId: string | null;
  /** Ob Strix fehlende DNS-Einträge anlegt. Nur beim Anlegen. */
  dns: boolean;
  onDns: (dns: boolean) => void;
}) {
  const { t, rich } = useT();
  const zones = useZoneNames();
  const managed = domains.some((domain) => zones.some((zone) => domain.trim().toLowerCase().endsWith(zone.name.toLowerCase())));
  return (
    <section className="form-section">
      <div className="form-section-head">
        <span className="form-section-icon">
          <Globe size={17} />
        </span>
        <div>
          <div className="form-label-row">
            <div className="form-section-title">{t('Domains')}</div>
            <InfoHint
              text={t(
                'HAProxy liest nur, zu welcher Domain ein Besucher will, und reicht die verschlüsselte Verbindung unverändert weiter. Zertifikat, Anmeldung und Kopfzeilen sind Sache des Ziels. Statistik und Log zeigen Verbindungen, keine einzelnen Seiten.'
              )}
            />
          </div>
          <div className="form-section-sub">{t('Was auf Port 443 für sie ankommt, geht ans Ziel.')}</div>
        </div>
      </div>

      <div className="form-group">
        <div className="form-list">
          {domains.map((domain, index) => (
            <div className="form-list-row" key={index}>
              <DomainInput
                value={domain}
                onChange={(next) => onDomains(domains.map((entry, i) => (i === index ? next : entry)))}
                zones={zones}
                placeholder={index === 0 ? 'app.example.org' : 'www.example.org'}
                ariaLabel={t(index === 0 ? 'Domain' : 'Weitere Domain')}
              />
              {domains.length > 1 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  data-tooltip={t('Zeile entfernen')}
                  aria-label={t('Zeile entfernen')}
                  onClick={() => onDomains(domains.filter((_, i) => i !== index))}
                >
                  <X size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
        <div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onDomains([...domains, ''])}>
            <Plus size={14} />
            {t('Domain hinzufügen')}
          </button>
        </div>
        {editingId && <span className="form-hint">{rich('Kennung: {id}', { id: <code>{editingId}</code> })}</span>}
      </div>

      {!editingId && managed && (
        <div className="form-subsection">
          <div className="form-subsection-head">
            <div>
              <div className="form-section-title">{t('DNS-Einträge anlegen')}</div>
              <div className="form-section-sub">{t('Für Domains in Ihren Zonen, wo noch keiner steht.')}</div>
            </div>
            <label className="toggle-switch">
              <input type="checkbox" checked={dns} onChange={(event) => onDns(event.target.checked)} aria-label={t('DNS-Einträge anlegen')} />
              <span className="toggle-slider" />
            </label>
          </div>
        </div>
      )}

      <div className="form-group">
        <label className="form-label" htmlFor="stream-name">{t('Name')}</label>
        <input
          id="stream-name"
          className="form-input"
          value={name}
          onChange={(event) => onName(event.target.value)}
          maxLength={STREAM_NAME_MAX}
          autoComplete="off"
        />
        <span className="form-hint">{t('Freiwillig. Ohne Namen steht die Domain in der Liste.')}</span>
      </div>

      <div className="alert alert-info">
        {t('Das Ziel braucht ein eigenes gültiges Zertifikat. Eine Anmeldung, Schutzregeln oder Kopfzeilen von Strix gibt es hier nicht, HAProxy sieht nicht in die Verbindung hinein.')}
      </div>
    </section>
  );
}
