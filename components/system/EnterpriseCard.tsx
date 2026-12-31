'use client';

import { ArrowLeftRight, BadgeCheck, Building2, Fingerprint, Globe, Palette, Send, ShieldCheck, type LucideIcon } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import FeatureSwitchCard from '@/components/system/FeatureSwitchCard';
import { ENTERPRISE_FEATURES, type EnterpriseFeature } from '@/lib/enterprise-features';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

/** Was dazukommt, und wo es dann steht. */
const FEATURES: Record<EnterpriseFeature, { icon: LucideIcon; title: string; text: string }> = {
  oidc: {
    icon: Fingerprint,
    title: msgid('Anmeldung über OIDC'),
    text: msgid('Entra, Google, Authentik, Keycloak. Steht unter „Benutzer“.'),
  },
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
  const { session } = useApp();
  const { t } = useT();

  return (
    <FeatureSwitchCard
      icon={Building2}
      title={t('Enterprise-Modus')}
      hint={t('Der Modus blendet nur ein und aus. Was schon eingerichtet ist, läuft weiter und bleibt auch ohne ihn sichtbar.')}
      subtitle={t('Zeigt Funktionen für größere Umgebungen.')}
      enabled={enabled}
      onChange={onChange}
    >
      {(shown) =>
        ENTERPRISE_FEATURES.map((key) => {
          const { icon: Icon, title, text } = FEATURES[key];
          const kept = !enabled && session.features?.[key] === true;
          return (
            <div key={key} className={`feature-row${shown || kept ? ' is-on' : ''}`}>
              <Icon size={16} />
              <span>
                <strong>{t(title)}</strong>
                <small>{t(text)}</small>
                {kept && <small>{t('Eingerichtet, bleibt sichtbar.')}</small>}
              </span>
            </div>
          );
        })
      }
    </FeatureSwitchCard>
  );
}
