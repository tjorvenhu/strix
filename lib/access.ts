/**
 * Was ein API-Key oder ein Konto darf, und was jede Route dafür verlangt.
 *
 * Drei Rechte, mehr nicht: „Nur lesen“ liest alles. „Reverse-Proxy“ liest und schreibt, was zu
 * einem Ziel gehört, und nichts darüber hinaus. „Alles“ darf alles. Feinere Bereiche hieße eine
 * Auswahl, bei der man für ein Deploy-Skript raten müsste. Für Konten kommt „Nur Websites“ dazu:
 * die kommen gar nicht erst in die Oberfläche (`lib/session.ts`).
 *
 * ── Was hier fehlt, ist zu ──
 *
 * Eine Route, die nicht in `ROUTES` steht, verlangt „Alles“, auch zum Lesen. Eine neue ist damit
 * nie aus Versehen für einen eingeschränkten Key oder ein eingeschränktes Konto offen, und
 * `tests/security/access.test.ts` verlangt für jede eine Zeile. Durchgesetzt wird es an je einer
 * Stelle: `requireServiceToken` für Keys, `requireSession` für Konten. Die Werkzeuge des
 * MCP-Servers nennen ihren Bereich selbst (`area` in `lib/mcp/tools.ts`), auch dort heißt keine
 * Angabe „Alles“.
 *
 * Rein, ohne Datenbank: die Oberfläche fragt dieselbe Tabelle, bevor sie einen Knopf zeigt
 * (`useAllowed`). Eine zweite Liste, die davon abweichen könnte, gibt es nicht.
 */

import { msg, msgid, type Message } from './i18n/translate';

export const ACCESS_LEVELS = ['read', 'proxy', 'all'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export const ACCESS_LABELS: Record<AccessLevel, string> = {
  read: msgid('Nur lesen'),
  proxy: msgid('Reverse-Proxy'),
  all: msgid('Alles'),
};

/** Die Arten von Konten. `website` kommt nur durch die Anmeldung vor Websites. */
export const USER_ROLES = ['all', 'proxy', 'read', 'website'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ROLE_LABELS: Record<UserRole, string> = { ...ACCESS_LABELS, website: msgid('Nur Websites') };

export const ROLE_HINTS: Record<UserRole, string> = {
  all: msgid('Verwaltet Strix, mit Konten, Updates und Sicherung.'),
  proxy: msgid('Ziele, Zertifikate und Statistik. Keine Einstellungen von Strix.'),
  read: msgid('Sieht alles außer Geheimnissen. Ändert nichts.'),
  website: msgid('Kommt nur auf Websites, für die Sie das Konto freigeben.'),
};

export function isUserRole(value: unknown): value is UserRole {
  return (USER_ROLES as readonly unknown[]).includes(value);
}

/** Was hinter den Rechten eines API-Keys steckt. */
export const ACCESS_HINTS: Record<AccessLevel, string> = {
  read: msgid('Liest alles, was die API ausgibt. Ändert nichts.'),
  proxy: msgid('Ziele, TCP, Gruppen, Zertifikate und ihre Läufe, lesen und ändern.'),
  all: msgid('Auch Einstellungen, Updates, Sicherung und Protokoll.'),
};

/** `proxy`: gehört zu einem Ziel. `own`: das eigene Konto, das verwaltet jeder selbst. `system`: alles andere. */
export type AccessArea = 'proxy' | 'own' | 'system';

export interface AccessNeed {
  area: AccessArea;
  write: boolean;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

const read = (area: AccessArea): AccessNeed => ({ area, write: false });
const write = (area: AccessArea): AccessNeed => ({ area, write: true });

/** Je Route unter `app/`, in der Schreibweise ihres Ordners. */
export const ROUTES: Readonly<Record<string, Partial<Record<HttpMethod, AccessNeed>>>> = {
  // Jeder Key darf sich verbinden. Welche Werkzeuge er sieht, entscheidet `allows` je Werkzeug.
  '/api/mcp': { POST: read('proxy') },

  '/api/internal/haproxy/proxies': { GET: read('proxy') },
  '/api/internal/haproxy/services': { GET: read('proxy'), POST: write('proxy') },
  '/api/internal/haproxy/services/preview': { POST: write('system') },
  '/api/internal/haproxy/services/[id]': { GET: read('proxy'), PATCH: write('proxy'), DELETE: write('proxy') },
  '/api/internal/haproxy/streams': { GET: read('proxy'), POST: write('proxy') },
  '/api/internal/haproxy/streams/[id]': { GET: read('proxy'), PATCH: write('proxy'), DELETE: write('proxy') },
  '/api/internal/haproxy/portal': { GET: read('proxy'), POST: write('proxy'), PATCH: write('proxy'), DELETE: write('proxy') },
  '/api/internal/haproxy/portal/names': { GET: read('proxy'), POST: write('proxy') },
  '/api/internal/haproxy/portal/grants': { DELETE: write('proxy') },
  '/api/internal/haproxy/scopes': { GET: read('proxy'), POST: write('proxy'), DELETE: write('proxy') },
  '/api/internal/haproxy/runs': { GET: read('proxy') },
  '/api/internal/haproxy/runs/[id]': { GET: read('proxy') },
  '/api/internal/haproxy/certificates': { GET: read('proxy'), DELETE: write('proxy') },
  '/api/internal/haproxy/certificates/issue': { POST: write('proxy') },
  '/api/internal/haproxy/certificate-authorities': { GET: read('proxy'), POST: write('proxy'), DELETE: write('proxy') },
  '/api/internal/haproxy/target-check': { GET: read('proxy') },
  // Welche Zonen angebunden sind: davon hängt ab, ob ein Ziel seinen DNS-Eintrag bekommt.
  '/api/internal/dns/zones': { GET: read('proxy') },
  // Für welche Domains ein CNAME eingerichtet ist: davon hängt ab, ob ein Zertifikat ausstellbar ist.
  '/api/internal/dns/delegations': { GET: read('proxy'), POST: write('system') },
  '/api/internal/dns/delegations/[id]': { GET: read('proxy'), DELETE: write('system') },

  '/api/internal/haproxy/settings': { GET: read('system'), PATCH: write('system') },
  '/api/internal/haproxy/base-config': { GET: read('system'), POST: write('system'), PATCH: write('system') },
  '/api/internal/haproxy/versions': { GET: read('system') },
  '/api/internal/haproxy/versions/[id]': { GET: read('system') },
  '/api/internal/haproxy/versions/[id]/restore': { POST: write('system') },
  '/api/internal/haproxy/error-pages': { GET: read('system'), POST: write('system') },
  '/api/internal/haproxy/log': { GET: read('system') },
  '/api/internal/haproxy/rejections': { GET: read('system') },
  '/api/internal/haproxy/origins': { GET: read('system') },
  '/api/internal/haproxy/stats': { GET: read('system') },

  '/api/internal/audit': { GET: read('system') },
  '/api/internal/backup': { GET: read('system'), PATCH: write('system'), POST: write('system') },
  '/api/internal/backup/runs/[id]': { GET: read('system') },
  '/api/internal/geoip': { GET: read('system'), PATCH: write('system') },
  '/api/internal/geoip/refresh': { POST: write('system') },
  '/api/internal/health': { GET: read('system') },
  '/api/internal/mail/test': { POST: write('system') },
  '/api/internal/metrics': { GET: read('system') },
  '/api/internal/settings': { GET: read('system'), PATCH: write('system') },
  '/api/internal/settings/address': { GET: read('system') },
  '/api/internal/settings/certificates': { PUT: write('system') },
  '/api/internal/sync': { GET: read('system'), POST: write('system') },
  '/api/internal/sync/runs/[id]': { GET: read('system') },
  '/api/internal/system': { GET: read('system') },
  '/api/internal/system/haproxy': { GET: read('system'), POST: write('system') },
  '/api/internal/updates': { GET: read('system') },
  '/api/internal/updates/[component]': { POST: write('system') },
  '/api/internal/updates/runs/[id]': { GET: read('system') },

  /* ── Die Oberfläche ──
   * Wie bei den Keys, mit einem Unterschied: Übersicht, Statistik, Logs und Besucher gehören hier zu
   * den Zielen. Wer ein Ziel betreut, muss sehen, ob es läuft und wer es aufruft. */

  '/api/account': { GET: read('own') },
  '/api/account/2fa': { DELETE: write('own') },
  '/api/account/2fa/recovery-codes': { POST: write('own') },
  '/api/account/2fa/setup': { POST: write('own') },
  '/api/account/2fa/verify': { POST: write('own') },
  '/api/account/identities': { POST: write('own') },
  '/api/account/identities/[id]': { DELETE: write('own') },
  '/api/account/locale': { PUT: write('own') },
  '/api/account/passkeys': { GET: read('own'), POST: write('own') },
  '/api/account/passkeys/[id]': { PATCH: write('own'), DELETE: write('own') },
  '/api/account/passkeys/options': { POST: write('own') },
  '/api/account/password': { POST: write('own') },
  '/api/account/security': { GET: read('own'), POST: write('own') },
  // Die Antwort auf eine eigene Anfrage, deren Verbindung abriss.
  '/api/answers/[id]': { GET: read('own') },
  '/api/errors/[code]': { GET: read('own') },

  '/api/activity': { GET: read('proxy') },
  '/api/nav-counts': { GET: read('proxy') },
  '/api/search': { GET: read('proxy') },
  '/api/system': { GET: read('proxy') },
  '/api/settings/status': { GET: read('proxy') },
  '/api/dns/match': { GET: read('proxy') },
  '/api/dns/zones/names': { GET: read('proxy') },
  '/api/haproxy/services': { GET: read('proxy'), POST: write('proxy') },
  // Nur für eigene Zeilen, und die ändert nur „Alles“.
  '/api/haproxy/services/preview': { POST: write('system') },
  '/api/haproxy/services/[id]': { PATCH: write('proxy'), DELETE: write('proxy') },
  '/api/haproxy/streams': { GET: read('proxy'), POST: write('proxy') },
  '/api/haproxy/streams/[id]': { PATCH: write('proxy'), DELETE: write('proxy') },
  '/api/haproxy/scopes': { POST: write('proxy'), DELETE: write('proxy') },
  '/api/haproxy/site-users': { GET: read('proxy') },
  '/api/haproxy/portal': { GET: read('proxy'), POST: write('proxy'), PATCH: write('proxy'), DELETE: write('proxy') },
  '/api/haproxy/portal/design': { GET: read('proxy'), PUT: write('proxy') },
  '/api/haproxy/portal/names': { GET: read('proxy'), POST: write('proxy') },
  '/api/haproxy/portal/grants': { DELETE: write('proxy') },
  '/api/haproxy/countries': { GET: read('proxy') },
  // Fragt nur, ob unter einer Adresse etwas antwortet, und wird deshalb wie ein Lesen behandelt.
  '/api/haproxy/target-help': { GET: read('proxy'), POST: read('proxy') },
  '/api/haproxy/import': { POST: write('proxy') },
  '/api/haproxy/import/preview': { POST: write('proxy') },
  '/api/haproxy/runs': { GET: read('proxy') },
  '/api/haproxy/runs/[id]': { GET: read('proxy') },
  '/api/haproxy/runs/acknowledge': { POST: write('proxy') },
  '/api/haproxy/certificates': { GET: read('proxy'), POST: write('proxy'), DELETE: write('proxy') },
  '/api/haproxy/certificates/issue': { POST: write('proxy') },
  '/api/haproxy/certificate-authorities': { GET: read('proxy'), POST: write('proxy'), DELETE: write('proxy') },
  '/api/haproxy/stats': { GET: read('proxy') },
  '/api/haproxy/stats/connections': { GET: read('proxy') },
  '/api/haproxy/stats/live': { GET: read('proxy') },
  '/api/haproxy/stats/live/now': { GET: read('proxy') },
  '/api/haproxy/stats/targets': { GET: read('proxy') },
  '/api/haproxy/traffic': { GET: read('proxy') },
  '/api/haproxy/traffic/detail': { GET: read('proxy') },
  '/api/haproxy/origins': { GET: read('proxy') },
  '/api/haproxy/log': { GET: read('proxy') },
  '/api/haproxy/shield/rejections': { GET: read('proxy') },
  '/api/haproxy/trial': { GET: read('proxy'), POST: write('system') },

  '/api/haproxy/settings': { GET: read('system'), PATCH: write('system') },
  '/api/haproxy/blocks': { POST: write('system') },
  '/api/haproxy/shield': { GET: read('system'), PATCH: write('system') },
  '/api/haproxy/shield/exceptions': { POST: write('system') },
  '/api/haproxy/shield/hits': { DELETE: write('system') },
  '/api/haproxy/shield/lists': { POST: write('system') },
  '/api/haproxy/base-config': { GET: read('system'), POST: write('system'), PATCH: write('system') },
  '/api/haproxy/versions': { GET: read('system') },
  '/api/haproxy/versions/[id]': { GET: read('system') },
  '/api/haproxy/versions/[id]/restore': { POST: write('system') },
  '/api/haproxy/error-pages': { GET: read('system'), POST: write('system') },
  '/api/haproxy/error-pages/design': { GET: read('system'), PUT: write('system'), DELETE: write('system') },
  '/api/haproxy/dns-credentials': { PUT: write('system'), DELETE: write('system') },
  // Private Schlüssel: auch das Herunterladen ist kein Lesen.
  '/api/haproxy/standalone': { POST: write('system') },
  // Liest und zeigt eine fremde Konfiguration im Ganzen.
  '/api/haproxy/takeover': { GET: write('system'), POST: write('system'), DELETE: write('system') },
  '/api/haproxy/takeover/upload': { POST: write('system') },

  '/api/audit': { GET: read('system') },
  '/api/audit/export': { POST: read('system') },
  '/api/audit/settings': { GET: read('system'), PATCH: write('system') },
  '/api/audit/test': { POST: write('system') },
  '/api/backup': { GET: read('system'), PATCH: write('system'), POST: write('system') },
  '/api/backup/download': { POST: write('system') },
  '/api/backup/encryption': { PUT: write('system') },
  '/api/backup/restore': { GET: read('system'), DELETE: write('system') },
  '/api/backup/restore/check': { POST: write('system') },
  '/api/backup/restore/runs/[id]': { GET: read('system') },
  '/api/backup/restore/start': { POST: write('system') },
  '/api/backup/restore/unlock': { POST: write('system') },
  '/api/backup/restore/upload': { POST: write('system') },
  '/api/backup/runs/[id]': { GET: read('system') },
  '/api/branding': { GET: read('system'), PATCH: write('system') },
  '/api/dns/zones': { GET: read('system'), POST: write('system') },
  '/api/dns/zones/[id]': { PATCH: write('system'), DELETE: write('system') },
  '/api/dns/delegations': { GET: read('system'), POST: write('system') },
  '/api/dns/delegations/[id]': { GET: read('system'), DELETE: write('system') },
  '/api/geoip': { GET: read('system'), POST: write('system'), PATCH: write('system'), DELETE: write('system') },
  '/api/geoip/refresh': { POST: write('system') },
  '/api/mail/status': { GET: read('system') },
  '/api/mail/test': { POST: write('system') },
  '/api/notifications/channels': { GET: read('system'), POST: write('system') },
  '/api/notifications/channels/[id]': { PATCH: write('system'), DELETE: write('system') },
  '/api/notifications/channels/[id]/test': { POST: write('system') },
  '/api/settings': { GET: read('system'), PATCH: write('system') },
  '/api/settings/address': { GET: read('system'), POST: write('system') },
  '/api/settings/address/dns-record': { PUT: write('system') },
  '/api/settings/certificates': { PUT: write('system') },
  '/api/settings/service-tokens': { GET: read('system'), POST: write('system') },
  '/api/settings/service-tokens/[id]': { PATCH: write('system'), DELETE: write('system') },
  '/api/setup/address': { GET: write('system'), PUT: write('system') },
  '/api/setup/certificates': { PUT: write('system') },
  '/api/setup/dns': { PUT: write('system') },
  '/api/setup/dns-record': { PUT: write('system') },
  '/api/setup/exposure': { PUT: write('system') },
  '/api/setup/login': { PUT: write('system') },
  '/api/setup/run': { POST: write('system') },
  '/api/setup/status': { POST: write('system') },
  '/api/sync': { GET: read('system'), PATCH: write('system'), POST: write('system') },
  '/api/sync/key': { POST: write('system') },
  '/api/sync/peers': { POST: write('system') },
  '/api/sync/peers/[id]': { DELETE: write('system') },
  '/api/sync/runs/[id]': { GET: read('system') },
  '/api/system/haproxy': { GET: read('system'), POST: write('system') },
  '/api/updates': { GET: read('system'), POST: write('system') },
  '/api/updates/[component]': { POST: write('system') },
  '/api/updates/runs/[id]': { GET: read('system') },
  '/api/identity-providers': { GET: read('system'), POST: write('system') },
  '/api/identity-providers/[id]': { PATCH: write('system'), DELETE: write('system') },
  '/api/identity-providers/[id]/trial': { POST: write('system') },
  '/api/identity-providers/check': { POST: write('system') },
  '/api/identity-providers/trials/[id]': { GET: read('system') },
  '/api/user-groups': { GET: read('system'), POST: write('system') },
  '/api/user-groups/[id]': { PATCH: write('system'), DELETE: write('system') },
  '/api/users': { GET: read('system'), POST: write('system') },
  '/api/users/[id]': { PATCH: write('system'), DELETE: write('system') },
};

const PATTERNS = Object.entries(ROUTES).map(([route, methods]) => ({
  pattern: new RegExp(`^${route.replace(/\[\w+\]/g, '[^/]+')}$`),
  methods,
}));

/** Unbekannt heißt schreibend und außerhalb des Proxys: das darf nur „Alles“. */
const CLOSED: AccessNeed = write('system');

export function needOf(method: string, pathname: string): AccessNeed {
  // Next beantwortet HEAD mit dem Handler für GET.
  const key = (method === 'HEAD' ? 'GET' : method) as HttpMethod;
  const methods = ROUTES[pathname] ?? PATTERNS.find((entry) => entry.pattern.test(pathname))?.methods;
  return methods?.[key] ?? CLOSED;
}

export function allows(level: AccessLevel, need: AccessNeed): boolean {
  if (need.area === 'own') return true;
  switch (level) {
    case 'all':
      return true;
    case 'read':
      return !need.write;
    case 'proxy':
      return need.area === 'proxy';
  }
}

/** Was jemand in der Oberfläche liest, dessen Konto dafür nicht reicht. */
export function accountRefusal(level: AccessLevel): Message {
  return level === 'read'
    ? msg('Ihr Konto darf nur lesen.')
    : msg('Ihr Konto darf Ziele und Zertifikate verwalten, das hier nicht. Ein Konto mit „Alles“ kann es.');
}

/** Was der Aufrufer mit einem API-Key liest. Mit Grund: sein Key ist echt, und sonst sucht er den Fehler beim Schlüssel. */
export function accessRefusal(level: AccessLevel | null): Message {
  switch (level) {
    case 'read':
      return msg('Dieser API-Key darf nur lesen.');
    case 'proxy':
      return msg('Dieser API-Key gilt nur für Ziele, TCP, Gruppen, Zertifikate und ihre Läufe.');
    default:
      return msg('Das Recht dieses API-Keys kennt diese Fassung von Strix nicht.');
  }
}

/**
 * Das Recht aus der Zeile eines Keys (`ServiceToken.areas`). Leer steht an jedem Key von vor den
 * Rechten und heißt „Alles“. Ein unbekannter Wert (von einer neueren Fassung) heißt nichts.
 */
export function accessOf(areas: string | null | undefined): AccessLevel | null {
  if (areas === null || areas === undefined || areas === '') return 'all';
  return ACCESS_LEVELS.includes(areas as AccessLevel) ? (areas as AccessLevel) : null;
}

/**
 * Ob nach dieser Änderung jemand einen neuen Zugang zu allem hätte: dann verlangt die Route das eigene
 * Passwort, und der Dialog zeigt das Feld dafür. `effectiveRole` zählt die Benutzergruppen mit: wer
 * „Alles“ nur durch eine Gruppe hat, öffnet mit einem neuen Passwort genauso viel.
 */
export function opensEverything(
  before: { role: UserRole; effectiveRole: UserRole; blocked: boolean },
  change: { role?: UserRole; blocked?: boolean; password: boolean }
): boolean {
  if ((change.role ?? before.role) !== 'all' && before.effectiveRole !== 'all') return false;
  return change.password || (change.role === 'all' && before.role !== 'all') || (before.blocked && change.blocked === false);
}
