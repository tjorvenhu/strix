'use client';

import { ArrowLeftRight, BadgeCheck, Building2, Fingerprint, Globe, Palette, Send, ShieldCheck } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import FeatureTiles, { type FeatureTile } from '@/components/system/FeatureTiles';
import { ENTERPRISE_FEATURES, type EnterpriseFeature } from '@/lib/enterprise-features';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

/** Was dazukommt, und wo es dann steht. */
const FEATURES: Record<EnterpriseFeature, Omit<FeatureTile<EnterpriseFeature>, 'key'>> = {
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

/** Was größere Umgebungen brauchen, einzeln an und aus. Was Ausschalten ausblendet und was nicht, steht in `lib/enterprise.ts`. */
export default function EnterpriseCard({ enabled, onChange }: { enabled: readonly EnterpriseFeature[]; onChange: (next: EnterpriseFeature[]) => Promise<void> }) {
  const { session } = useApp();
  const { t } = useT();

  return (
    <FeatureTiles
      icon={Building2}
      title={t('Enterprise-Funktionen')}
      hint={t('Ausschalten blendet eine Funktion nur aus. Was schon eingerichtet ist, läuft weiter und bleibt sichtbar.')}
      subtitle={t('Für größere Umgebungen. Anklicken schaltet an und aus.')}
      tiles={ENTERPRISE_FEATURES.map((key) => ({
        key,
        ...FEATURES[key],
        note: !enabled.includes(key) && session.features?.[key] === true ? t('Eingerichtet, bleibt sichtbar.') : undefined,
      }))}
      enabled={enabled}
      onChange={onChange}
      className=" is-seven"
    />
  );
}
