import { ArrowLeftRight, BadgeCheck, Ban, Bot, Fingerprint, Globe, Palette, ScanSearch, Send, ShieldCheck, UserX, type LucideIcon } from 'lucide-react';
import type { EnterpriseFeature } from '@/lib/enterprise-features';
import type { ExperimentalFeature } from '@/lib/haproxy/experimental-features';
import { msgid } from '@/lib/i18n/translate';

/** Die Kacheln unter „Allgemein“. Eine Liste für die Karten und für die Suche (`components/shell/searchIndex.ts`). */
export interface FeatureTile<T extends string> {
  key: T;
  icon: LucideIcon;
  title: string;
  /** Was dazukommt, und wo es dann steht. */
  text: string;
  /** Suchwörter, nie zu sehen. */
  words: string;
  /** Ausgeschaltet, aber schon eingerichtet und deshalb trotzdem zu sehen. */
  note?: string;
}

export const ENTERPRISE_TILES: readonly FeatureTile<EnterpriseFeature>[] = [
  { key: 'oidc', icon: Fingerprint, title: msgid('Anmeldung über OIDC'), text: msgid('Entra, Google, Authentik, Keycloak. Steht unter „Benutzer“.'), words: 'sso single sign on provider anbieter azure microsoft login openid' },
  { key: 'sync', icon: ArrowLeftRight, title: msgid('Abgleich'), text: msgid('Ein zweiter Server übernimmt Konfiguration und Zertifikate.'), words: 'ha hochverfügbar high availability cluster failover replica knoten sync' },
  { key: 'siem', icon: Send, title: msgid('Weiterleitung an SIEM'), text: msgid('Das Audit-Log geht zusätzlich an Syslog oder HTTP.'), words: 'splunk elastic forward protokoll' },
  { key: 'authorities', icon: BadgeCheck, title: msgid('Zertifizierungsstellen'), text: msgid('Ziele gegen die eigene CA prüfen. Steht unter „Zertifikate“.'), words: 'ca root authority client zertifikat mtls crl' },
  { key: 'acmeServer', icon: ShieldCheck, title: msgid('Eigener ACME-Server'), text: msgid('Zertifikate von der eigenen CA. Steht unter „Zertifikate“.'), words: 'acme directory eab step-ca smallstep zerossl lets encrypt ca custom server' },
  { key: 'dnsServers', icon: Globe, title: msgid('Eigene Nameserver'), text: msgid('RFC 2136 und Infoblox als Anbieter unter „DNS“.'), words: 'bind tsig rfc2136 powerdns custom dns server' },
  { key: 'branding', icon: Palette, title: msgid('Darstellung'), text: msgid('Eigenes Logo, eigener Name und eigene Farbe.'), words: 'branding logo farbe favicon theme' },
];

export const EXPERIMENTAL_TILES: readonly FeatureTile<ExperimentalFeature>[] = [
  { key: 'patterns', icon: ScanSearch, title: msgid('Angriffsmuster'), text: msgid('Lehnt Anfragen ab, die nach einem Einbruch aussehen.'), words: 'waf pattern scanner sql injection' },
  { key: 'behaviour', icon: UserX, title: msgid('Auffälliges Verhalten'), text: msgid('Sperrt bei Passwortraten und beim Absuchen.'), words: 'brute force fail2ban behaviour' },
  { key: 'lists', icon: Ban, title: msgid('Sperrlisten'), text: msgid('Weist bekannte Angreifer ab, täglich aktualisiert.'), words: 'blocklist spamhaus tor vpn' },
  { key: 'bot', icon: Bot, title: msgid('Bot-Prüfung'), text: msgid('Neue Besucher lösen erst eine kleine Aufgabe.'), words: 'captcha challenge crawler turnstile' },
];

/** Wohin die Suche führt: die Kachel leuchtet dort kurz auf. */
export const featureHref = (key: string) => `/system?funktion=${key}`;
