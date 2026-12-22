'use client';

import { useState } from 'react';
import { ArrowLeftRight, BadgeCheck, Building2, Globe, Loader2, Palette, Send, ShieldCheck, type LucideIcon } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { ENTERPRISE_FEATURES, type EnterpriseFeature } from '@/lib/enterprise-features';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

/** Was dazukommt, und wo es dann steht. */
const FEATURES: Record<EnterpriseFeature, { icon: LucideIcon; title: string; text: string }> = {
  sync: {
    icon: ArrowLeftRight,
    title: msgid('Abgleich'),
    text: msgid('Ein zweiter Server übernimmt Konfiguration und Zertifikate.'),
  },
  siem: {
    icon: Send,
    title: msgid('Weiterleitung an SIEM'),
    text: msgid('Das Audit-Log geht zusätzlich an Syslog oder HTTP.'),
  },
  authorities: {
    icon: BadgeCheck,
    title: msgid('Zertifizierungsstellen'),
    text: msgid('Ziele gegen die eigene CA prüfen. Steht unter „Zertifikate“.'),
  },
  acmeServer: {
    icon: ShieldCheck,
    title: msgid('Eigener ACME-Server'),
    text: msgid('Zertifikate von der eigenen CA. Steht unter „Zertifikate“.'),
  },
  dnsServers: {
    icon: Globe,
    title: msgid('Eigene Nameserver'),
    text: msgid('RFC 2136 und Infoblox als Anbieter unter „DNS“.'),
  },
  branding: {
    icon: Palette,
    title: msgid('Darstellung'),
    text: msgid('Eigenes Logo, eigener Name und eigene Farbe.'),
  },
};

/** Der Schalter unter „Allgemein". Was er ausblendet und was nicht, steht in `lib/enterprise.ts`. */
export default function EnterpriseCard({ enabled, onChange }: { enabled: boolean; onChange: (next: boolean) => Promise<void> }) {
  const { session, reload } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const [wanted, setWanted] = useState<boolean | null>(null);
  const shown = wanted ?? enabled;

  async function toggle(next: boolean) {
    setWanted(next);
    try {
      await onChange(next);
      // Die Leiste liest aus der Sitzung, was zu zeigen ist.
      await reload();
    } catch (err) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Die Einstellung ließ sich nicht speichern.')) });
    } finally {
      setWanted(null);
    }
  }

  return (
    <div className="card sys-block">
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <Building2 size={17} strokeWidth={1.5} />
            {t('Enterprise-Modus')}
            <InfoHint text={t('Der Modus blendet nur ein und aus. Was schon eingerichtet ist, läuft weiter und bleibt auch ohne ihn sichtbar.')} />
          </h2>
          <p className="card-subtitle">{t('Zeigt Funktionen für größere Umgebungen.')}</p>
        </div>
        <span className="switch-busy">
          {wanted !== null && <Loader2 size={16} className="spin" />}
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={shown}
              disabled={wanted !== null}
              onChange={(event) => void toggle(event.target.checked)}
              aria-label={t('Enterprise-Modus')}
            />
            <span className="toggle-slider" />
          </label>
        </span>
      </div>
      <div className="feature-list">
        {ENTERPRISE_FEATURES.map((key) => {
          const { icon: Icon, title, text } = FEATURES[key];
          const kept = !enabled && session.features?.[key] === true;
          return (
            <div key={key} className={`feature-row${shown || kept ? ' is-on' : ''}`}>
              <Icon size={16} strokeWidth={1.5} />
              <span>
                <strong>{t(title)}</strong>
                <small>{t(text)}</small>
                {kept && <small>{t('Eingerichtet, bleibt sichtbar.')}</small>}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
