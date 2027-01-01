import {
  Activity, Ban, BadgeCheck, Bot, Building2, Cable, Clock, Cpu, DatabaseBackup, FileClock, FileCog, FileWarning, FlaskConical, Globe, KeyRound, Languages, ListX, Lock, Mail,
  MapPinned, Palette, PackageCheck, Plug, Radio, Scale, ScanSearch, ScrollText, Send, ShieldAlert, ShieldCheck, SlidersHorizontal, Undo2, UserRound, UsersRound, UserX, type LucideIcon,
} from 'lucide-react';
import { ENTERPRISE_TILES, EXPERIMENTAL_TILES, featureHref } from '@/components/system/features';
import type { Action } from '@/components/useAllowed';
import { msgid } from '@/lib/i18n/translate';
import type { SessionData } from '@/lib/types';

/**
 * Was die Suche (Strg K) außer den Seiten der Leiste kennt: Reiter, einzelne Einstellungen und Karten.
 *
 * `words` sind Suchwörter und nie zu sehen, deutsch und englisch gemischt: wonach jemand sucht, der den Namen
 * in Strix nicht kennt. Neue Einstellung, neue Zeile: `tests/ui/search-index.test.ts` prüft, dass jeder Reiter
 * einer Seite hier steht.
 */
export interface SearchEntry {
  title: string;
  /** Die Seite, auf der es steht. */
  page: string;
  href: string;
  words: string;
  icon: LucideIcon;
  needs?: Action;
  feature?: keyof NonNullable<SessionData['features']>;
}

const SETTINGS: Action = 'GET /api/settings';
const PROXY: Action = 'GET /api/haproxy/settings';
const SHIELD: Action = 'GET /api/haproxy/shield';
const TARGETS: Action = 'GET /api/haproxy/services';
const CERTS: Action = 'GET /api/haproxy/certificates';
const NOTIFY: Action = 'GET /api/notifications/channels';

/** Suchwörter für die Seiten der Leiste selbst, nach ihrer Adresse. */
export const PAGE_WORDS: Record<string, string> = {
  '/dashboard': 'dashboard start startseite home overview zustand status kennzahlen',
  '/reverse-proxy': 'reverse proxy target dienst service website domain backend server weiterleitung redirect loadbalancer lastverteilung tcp port forward stream gruppe reserve backup healthcheck',
  '/reverse-proxy/zertifikate': 'certificate ssl tls https lets encrypt acme pem ablauf erneuern renew wildcard',
  '/dns': 'nameserver zone eintrag record a aaaa cname txt provider cloudflare hetzner ionos netcup infoblox',
  '/reverse-proxy/fehlerseiten': 'error page 404 502 503 wartung maintenance gestalten design html passwortabfrage',
  '/reverse-proxy/statistiken': 'stats traffic verkehr anfragen requests besuche grafik diagramm chart bytes antwortzeit latency',
  '/reverse-proxy/logs': 'protokoll access log vorgang run anfrage request fehler history verlauf',
  '/zugriff': 'access ip sperren block land länder country erlauben allow rate limit ratenbegrenzung ddos ausnahme',
  '/captive-portal': 'portal login anmelden ip freischalten freigabe vpn ssh gast hotspot',
  '/besucher': 'visitor geoip land country vpn tor rechenzentrum herkunft isp',
  '/reverse-proxy/schutz': 'waf firewall shield protection angriff attack bot sperrliste blocklist',
  '/updates': 'update version aktualisieren upgrade release neu image docker',
  '/backup': 'backup sicherung restore wiederherstellen zurückspielen export download archiv',
  '/abgleich': 'sync ha hochverfügbar high availability cluster failover replica knoten node',
  '/protokoll': 'audit log wer was wann änderung history nachweis siem',
  '/notifications': 'mail email smtp webhook telegram discord slack ntfy alarm alert notification meldung',
  '/system': 'general settings einstellungen adresse url domain experimentell enterprise',
  '/reverse-proxy/einstellungen': 'haproxy config konfiguration cfg timeout header fassung version grundkonfiguration',
  '/users': 'user account konto rolle rechte permission gruppe group oidc sso',
  '/reverse-proxy/api': 'api key token schlüssel mcp claude ki ai rest endpoint automatisierung',
  '/system/darstellung': 'branding logo farbe color theme name favicon icon design aussehen',
  '/konto': 'profil profile account passwort password sprache language 2fa passkey abmelden mein ich',
};

export const SEARCH_ENTRIES: SearchEntry[] = [
  // Konto
  { title: msgid('Sprache'), page: msgid('Konto'), href: '/konto?bereich=sprache', icon: Languages, words: 'der oberfläche language locale deutsch englisch german english übersetzung profil' },
  { title: msgid('Passwort ändern'), page: msgid('Konto'), href: '/konto', icon: KeyRound, words: 'password kennwort change' },
  { title: msgid('Zweiter Faktor'), page: msgid('Konto'), href: '/konto?bereich=zweiter-faktor', icon: ShieldCheck, words: '2fa mfa totp authenticator zweifaktor code wiederherstellungscode recovery' },
  { title: msgid('Passkeys'), page: msgid('Konto'), href: '/konto?bereich=passkeys', icon: KeyRound, words: 'passkey webauthn fingerabdruck windows hello yubikey fido' },
  { title: msgid('Anbieter'), page: msgid('Konto'), href: '/konto?bereich=anbieter', icon: BadgeCheck, words: 'verbinden google entra microsoft github verknüpfen link', feature: 'oidc' },
  // Allgemein
  { title: msgid('Adresse von Strix'), page: msgid('Allgemein'), href: '/system', icon: Globe, words: 'url domain hostname erreichbar umzug public address', needs: SETTINGS },
  { title: msgid('Experimentelle Funktionen'), page: msgid('Allgemein'), href: '/system', icon: FlaskConical, words: 'experimental beta schutzregeln feature einschalten', needs: SETTINGS },
  { title: msgid('Enterprise-Funktionen'), page: msgid('Allgemein'), href: '/system', icon: Building2, words: 'enterprise firma modus feature oidc siem abgleich einschalten', needs: SETTINGS },
  // Benachrichtigungen
  { title: msgid('SMTP-Konto'), page: msgid('Benachrichtigungen'), href: '/notifications', icon: Mail, words: 'mail email server absender postausgang testmail', needs: NOTIFY },
  { title: msgid('Empfänger'), page: msgid('Benachrichtigungen'), href: '/notifications?bereich=empfaenger', icon: UsersRound, words: 'recipient mail adresse wer bekommt', needs: NOTIFY },
  { title: msgid('Sprache der Mails'), page: msgid('Benachrichtigungen'), href: '/notifications?bereich=empfaenger', icon: Languages, words: 'language email englisch deutsch', needs: NOTIFY },
  { title: msgid('Ereignisse'), page: msgid('Benachrichtigungen'), href: '/notifications?bereich=ereignisse', icon: Radio, words: 'event wann alarm ausfall ablauf', needs: NOTIFY },
  { title: msgid('Kanäle'), page: msgid('Benachrichtigungen'), href: '/notifications?bereich=kanaele', icon: Send, words: 'channel webhook telegram discord slack teams ntfy gotify', needs: NOTIFY },
  // Updates und Sicherung
  { title: msgid('Selbsttätig aktualisieren'), page: msgid('Updates'), href: '/updates', icon: Clock, words: 'auto update automatisch uhrzeit nachts zeitplan', needs: 'GET /api/updates' },
  { title: msgid('Täglich sichern'), page: msgid('Sicherung'), href: '/backup', icon: DatabaseBackup, words: 'auf dem server sichern ordner sicherungsschlüssel backup zeitplan automatisch uhrzeit aufbewahrung s3 verschlüsseln encryption passwort herunterladen', needs: 'GET /api/backup' },
  { title: msgid('Zurückspielen'), page: msgid('Sicherung'), href: '/backup?bereich=zurueckspielen', icon: Undo2, words: 'restore wiederherstellen import archiv hochladen', needs: 'POST /api/backup' },
  { title: msgid('Historie'), page: msgid('Sicherung'), href: '/backup?bereich=historie', icon: FileClock, words: 'history lauf letzte sicherung', needs: 'GET /api/backup' },
  // Audit-Log
  { title: msgid('Einträge'), page: msgid('Audit-Log'), href: '/protokoll', icon: ScrollText, words: 'export csv json wer hat geändert', needs: 'GET /api/audit' },
  { title: msgid('Weiterleitung an SIEM'), page: msgid('Audit-Log'), href: '/protokoll?bereich=weiterleitung', icon: Send, words: 'an den syslog-server weiterleiten endpunkt selbst abholen syslog splunk elastic http forward', needs: 'GET /api/audit', feature: 'siem' },
  { title: msgid('Aufbewahrung'), page: msgid('Audit-Log'), href: '/protokoll?bereich=aufbewahrung', icon: Clock, words: 'retention löschen tage dsgvo', needs: 'GET /api/audit' },
  // Abgleich
  { title: msgid('Rolle'), page: msgid('Abgleich'), href: '/abgleich?bereich=rolle', icon: Cpu, words: 'dieses knotens kopplungsschlüssel adresse des folgeknotens was übertragen wird hauptknoten folgeknoten primary replica', needs: 'GET /api/sync', feature: 'sync' },
  { title: msgid('Zustand'), page: msgid('Abgleich'), href: '/abgleich', icon: Activity, words: 'status knoten verbindung', needs: 'GET /api/sync', feature: 'sync' },
  { title: msgid('Historie'), page: msgid('Abgleich'), href: '/abgleich?bereich=historie', icon: FileClock, words: 'history übertragung', needs: 'GET /api/sync', feature: 'sync' },
  // Benutzer
  { title: msgid('Konten'), page: msgid('Benutzer'), href: '/users', icon: UserRound, words: 'user anlegen passwort zurücksetzen sperren rolle rechte', needs: 'GET /api/users' },
  { title: msgid('Benutzergruppen'), page: msgid('Benutzer'), href: '/users?bereich=gruppen', icon: UsersRound, words: 'group team rechte rolle', needs: 'GET /api/users' },
  { title: msgid('Anbieter'), page: msgid('Benutzer'), href: '/users?bereich=anbieter', icon: BadgeCheck, words: 'neue konten von selbst anlegen rückkehr vom client-id client-secret oidc sso single sign on entra google authentik keycloak provider login', needs: 'GET /api/users', feature: 'oidc' },
  // Zertifikate
  { title: msgid('Zertifikate'), page: msgid('Zertifikate'), href: '/reverse-proxy/zertifikate', icon: ShieldCheck, words: 'hochladen upload pem erneuern', needs: 'GET /api/haproxy/certificates' },
  { title: msgid('Ausstellung'), page: msgid('Zertifikate'), href: '/reverse-proxy/zertifikate?bereich=ausstellung', icon: SlidersHorizontal, words: 'acme lets encrypt email dns-01 http-01 intern öffentlich eab directory wartezeit', needs: 'GET /api/haproxy/certificates' },
  { title: msgid('ACME-Server'), page: msgid('Zertifikate'), href: '/reverse-proxy/zertifikate?bereich=ausstellung', icon: ShieldCheck, words: 'eigener directory url eab step-ca zerossl ca', needs: CERTS, feature: 'acmeServer' },
  { title: msgid('Art der Installation'), page: msgid('Zertifikate'), href: '/reverse-proxy/zertifikate?bereich=ausstellung', icon: Globe, words: 'intern öffentlich nur im eigenen netz aus dem internet erreichbar homelab', needs: CERTS },
  { title: msgid('DNS-Zugangsdaten für Wildcards'), page: msgid('Zertifikate'), href: '/reverse-proxy/zertifikate?bereich=ausstellung', icon: KeyRound, words: 'token provider dns-01 wartezeit nach dem dns-eintrag propagation', needs: CERTS },
  { title: msgid('Zertifikate über einen CNAME-Eintrag'), page: msgid('Zertifikate'), href: '/reverse-proxy/zertifikate?bereich=ausstellung', icon: Globe, words: 'acme-dns delegation challenge alias', needs: CERTS },
  { title: msgid('Zertifizierungsstellen'), page: msgid('Zertifikate'), href: '/reverse-proxy/zertifikate?bereich=zertifizierungsstellen', icon: BadgeCheck, words: 'ca root authority client zertifikat mtls crl', needs: 'GET /api/haproxy/certificates', feature: 'authorities' },
  // HAProxy
  { title: msgid('Fassungen'), page: msgid('HAProxy'), href: '/reverse-proxy/einstellungen', icon: FileClock, words: 'version rollback zurück wiederherstellen konfiguration vergleichen diff', needs: PROXY },
  { title: msgid('Grundkonfiguration'), page: msgid('HAProxy'), href: '/reverse-proxy/einstellungen?bereich=grundkonfiguration', icon: FileCog, words: 'base config timeout tls version cipher log http3 quic', needs: PROXY },
  { title: msgid('Globale Einstellungen'), page: msgid('HAProxy'), href: '/reverse-proxy/einstellungen?bereich=https', icon: SlidersHorizontal, words: 'header kopfzeile hsts proxy protocol load balancer cloudflare', needs: PROXY },
  // Zugriff
  { title: msgid('Load Balancer davor'), page: msgid('HAProxy'), href: '/reverse-proxy/einstellungen?bereich=https', icon: Scale, words: 'proxy protocol accept-proxy vertrauen trusted echte ip', needs: PROXY },
  { title: msgid('Nur von bestimmten Adressen aufrufbar'), page: msgid('Zugriff'), href: '/zugriff', icon: Lock, words: 'oberfläche strix absichern whitelist allowlist', needs: PROXY },
  { title: msgid('Gesperrte Adressen'), page: msgid('Zugriff'), href: '/zugriff', icon: Ban, words: 'ip block blacklist sperren bann', needs: PROXY },
  { title: msgid('Länder'), page: msgid('Zugriff'), href: '/zugriff', icon: MapPinned, words: 'country geoip geoblocking sperren erlauben', needs: PROXY },
  { title: msgid('Ratenbegrenzung'), page: msgid('Zugriff'), href: '/zugriff', icon: Activity, words: 'anfragen je adresse zeitraum rate limit ddos anfragen 429', needs: PROXY },
  { title: msgid('Regeln'), page: msgid('Zugriff'), href: '/zugriff', icon: Lock, words: 'wer darf strix aufrufen oberfläche sperre', needs: PROXY },
  // Schutzregeln
  { title: msgid('Angriffe'), page: msgid('Schutzregeln'), href: '/reverse-proxy/schutz', icon: ScanSearch, words: 'wiederholte treffer sperren auffälliges verhalten gescheiterte anmeldungen waf muster pattern scanner brute force passwortraten fail2ban', needs: SHIELD, feature: 'experimental' },
  { title: msgid('Sperrlisten'), page: msgid('Schutzregeln'), href: '/reverse-proxy/schutz?bereich=sperrlisten', icon: ListX, words: 'bekannte angreifer und rechenzentren blocklist spamhaus tor vpn hosting rechenzentrum', needs: SHIELD, feature: 'lists' },
  { title: msgid('Bot-Prüfung'), page: msgid('Schutzregeln'), href: '/reverse-proxy/schutz?bereich=bots', icon: Bot, words: 'captcha challenge javascript turnstile crawler', needs: SHIELD, feature: 'bot' },
  { title: msgid('Ausnahmen'), page: msgid('Schutzregeln'), href: '/reverse-proxy/schutz?bereich=ausnahmen', icon: ShieldCheck, words: 'exception whitelist erlauben webhook pfad', needs: SHIELD, feature: 'experimental' },
  { title: msgid('Abgewiesen'), page: msgid('Schutzregeln'), href: '/reverse-proxy/schutz?bereich=abgewiesen', icon: ShieldAlert, words: '403 blockiert warum denied rejected gesperrt', needs: SHIELD },
  // Besucher
  { title: msgid('Woher sie kommen'), page: msgid('Besucher'), href: '/besucher', icon: MapPinned, words: 'herkunft vpn tor cloud mobil', needs: 'GET /api/haproxy/origins' },
  { title: msgid('Listen und Tabellen'), page: msgid('Besucher'), href: '/besucher?bereich=listen', icon: ListX, words: 'von hand hochladen geoip datenbank aktualisieren länder tabelle isp', needs: 'GET /api/geoip' },
  // Logs
  { title: msgid('Vorgänge'), page: msgid('Logs'), href: '/reverse-proxy/logs', icon: FileClock, words: 'run lauf änderung fehlgeschlagen', needs: 'GET /api/haproxy/log' },
  { title: msgid('HAProxy-Log'), page: msgid('Logs'), href: '/reverse-proxy/logs?ansicht=haproxy', icon: ScrollText, words: 'access zugriffe anfragen live fehler 500 404', needs: 'GET /api/haproxy/log' },
  // API
  { title: msgid('API-Keys'), page: msgid('API und MCP'), href: '/reverse-proxy/api', icon: KeyRound, words: 'token schlüssel anlegen', needs: 'GET /api/settings/service-tokens' },
  { title: msgid('Endpunkte'), page: msgid('API und MCP'), href: '/reverse-proxy/api?bereich=endpunkte', icon: Plug, words: 'rest curl dokumentation endpoint', needs: 'GET /api/settings/service-tokens' },
  { title: msgid('MCP'), page: msgid('API und MCP'), href: '/reverse-proxy/api?bereich=mcp', icon: Bot, words: 'claude cursor ki ai assistent', needs: 'GET /api/settings/service-tokens' },
  // Seiten für Besucher
  { title: msgid('Sprache der Vorgabetexte'), page: msgid('Fehlerseiten'), href: '/reverse-proxy/fehlerseiten', icon: Languages, words: 'language englisch deutsch fehlerseite', needs: 'GET /api/haproxy/error-pages' },
  { title: msgid('Seite der Passwortabfrage'), page: msgid('Fehlerseiten'), href: '/reverse-proxy/fehlerseiten', icon: Lock, words: 'password lock login design', needs: 'GET /api/haproxy/error-pages' },
  { title: msgid('Art der Seiten'), page: msgid('Fehlerseiten'), href: '/reverse-proxy/fehlerseiten', icon: Palette, words: 'selbst gestalten eigene html-datei design error page', needs: 'GET /api/haproxy/error-pages' },
  { title: msgid('Akzentfarbe'), page: msgid('Darstellung'), href: '/system/darstellung', icon: Palette, words: 'color branding farbe', needs: 'GET /api/branding', feature: 'branding' },
  { title: msgid('Eigenes Logo'), page: msgid('Darstellung'), href: '/system/darstellung', icon: Palette, words: 'und pille neben dem tab name des werkzeugs zeigen logo favicon icon symbol bild', needs: 'GET /api/branding', feature: 'branding' },
  // Wege ohne eigenen Eintrag in der Leiste
  { title: msgid('Aus einer haproxy.cfg importieren'), page: msgid('Ziele'), href: '/reverse-proxy/import', icon: FileCog, words: 'import übernehmen bestehend haproxy migration', needs: 'POST /api/haproxy/import' },
  { title: msgid('Ein HAProxy vom Host übernehmen'), page: msgid('Ziele'), href: '/reverse-proxy/uebernahme', icon: PackageCheck, words: 'zuerst zur probe auf anderen ports takeover umzug migration ablösen', needs: 'GET /api/haproxy/takeover' },
  { title: msgid('Fehlgeschlagene Vorgänge'), page: msgid('Logs'), href: '/reverse-proxy/logs?status=error', icon: FileWarning, words: 'fehler error failed run', needs: 'GET /api/haproxy/log' },
  { title: msgid('Gestörte Ziele'), page: msgid('Ziele'), href: '/reverse-proxy?zustand=gestoert', icon: UserX, words: 'down offline ausgefallen nicht erreichbar störung', needs: 'GET /api/haproxy/services' },
  // In jedem Ziel
  { title: msgid('Healthcheck'), page: msgid('Ziele, im Ziel unter „Ziel“'), href: '/reverse-proxy', icon: Activity, words: 'verbindungsprüfung health check statuscode pfad host erreichbar prüfen', needs: TARGETS },
  { title: msgid('Sitzungsbindung'), page: msgid('Ziele, im Ziel unter „Ziel“'), href: '/reverse-proxy', icon: Cable, words: 'sticky session cookie affinity lastverteilung', needs: TARGETS },
  { title: msgid('Verteilverfahren'), page: msgid('Ziele, im Ziel unter „Ziel“'), href: '/reverse-proxy', icon: Scale, words: 'balance roundrobin leastconn loadbalancer gewicht weight reserve backup', needs: TARGETS },
  { title: msgid('Pfad umschreiben'), page: msgid('Ziele, im Ziel unter „Erweitert“'), href: '/reverse-proxy', icon: SlidersHorizontal, words: 'rewrite path prefix strip pfad übernehmen', needs: TARGETS },
  { title: msgid('Passwort, Benutzer oder IP verlangen'), page: msgid('Ziele, im Ziel unter „Zugriff und Schutz“'), href: '/reverse-proxy', icon: Lock, words: 'sperre lock basic auth login anmeldung schützen erlaubte adressen whitelist captive portal', needs: TARGETS },
  { title: msgid('Ausnahmen von der Sperre'), page: msgid('Ziele, im Ziel unter „Zugriff und Schutz“'), href: '/reverse-proxy', icon: ShieldCheck, words: 'offene gesperrte pfade webhook api bypass whitelist', needs: TARGETS },
  { title: msgid('Client-Zertifikate'), page: msgid('Ziele, im Ziel unter „Erweitert“'), href: '/reverse-proxy', icon: BadgeCheck, words: 'mtls mutual tls client certificate', needs: TARGETS, feature: 'authorities' },
  { title: msgid('Von der Verhaltensprüfung ausnehmen'), page: msgid('Ziele, im Ziel unter „Zugriff und Schutz“'), href: '/reverse-proxy', icon: ShieldCheck, words: 'ausnahme bot fail2ban', needs: TARGETS, feature: 'behaviour' },
  { title: msgid('Pfad-Regeln'), page: msgid('Ziele, im Ziel unter „Erweitert“'), href: '/reverse-proxy', icon: SlidersHorizontal, words: 'path routing location pfad anderer dienst', needs: TARGETS },
  { title: msgid('Header'), page: msgid('Ziele, im Ziel unter „Erweitert“'), href: '/reverse-proxy', icon: FileCog, words: 'kopfzeilen request response hsts cors csp', needs: TARGETS },
  { title: msgid('Eigene HAProxy-Zeilen'), page: msgid('Ziele, im Ziel unter „Erweitert“'), href: '/reverse-proxy', icon: FileCog, words: 'custom config raw direktive', needs: TARGETS },
  { title: msgid('PROXY-Protokoll zum Ziel'), page: msgid('Ziele, im Ziel unter „Erweitert“'), href: '/reverse-proxy', icon: SlidersHorizontal, words: 'send-proxy proxy protocol client ip', needs: TARGETS },
  { title: msgid('Benutzer an das Ziel weitergeben'), page: msgid('Ziele, im Ziel unter „Zugriff und Schutz“'), href: '/reverse-proxy', icon: UserRound, words: 'header remote-user forward auth sso x-forwarded-user', needs: TARGETS },
  { title: msgid('Komprimierung'), page: msgid('Ziele, im Ziel unter „Erweitert“'), href: '/reverse-proxy', icon: SlidersHorizontal, words: 'gzip compression', needs: TARGETS },
  // Jede einzelne Funktion unter „Allgemein“, auch ausgeschaltet: gerade dann sucht sie jemand
  ...[...ENTERPRISE_TILES, ...EXPERIMENTAL_TILES].map(({ key, title, icon, words }): SearchEntry => ({
    title, page: msgid('Allgemein, an und aus'), href: featureHref(key), icon, words: `${words} enterprise experimentell aktivieren einschalten ausschalten enable`, needs: SETTINGS,
  })),
];
