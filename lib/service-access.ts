/**
 * Was ein API-Key darf, und was jede Route der API dafür verlangt.
 *
 * Drei Rechte, mehr nicht: „Nur lesen“ liest alles, was die API ausgibt. „Reverse-Proxy“ liest und
 * schreibt, was zu einem Ziel gehört, und nichts darüber hinaus. „Alles“ darf alles, was die API
 * kann. Feinere Bereiche hieße eine Auswahl, bei der man für ein Deploy-Skript raten müsste.
 *
 * ── Was hier fehlt, ist zu ──
 *
 * Eine Route, die nicht in `ROUTES` steht, verlangt „Alles“, auch zum Lesen. Eine neue ist damit
 * nie aus Versehen für einen eingeschränkten Key offen, und `tests/security/service-access.test.ts`
 * verlangt für jede eine Zeile. Durchgesetzt wird es an einer Stelle: `requireServiceToken`.
 * Die Werkzeuge des MCP-Servers nennen ihren Bereich selbst (`area` in `lib/mcp/tools.ts`), auch
 * dort heißt keine Angabe „Alles“.
 *
 * Rein, ohne Datenbank: die Seite „API und MCP“ nimmt von hier die Beschriftungen.
 */

import { msg, msgid, type Message } from './i18n/translate';

export const ACCESS_LEVELS = ['read', 'proxy', 'all'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export const ACCESS_LABELS: Record<AccessLevel, string> = {
  read: msgid('Nur lesen'),
  proxy: msgid('Reverse-Proxy'),
  all: msgid('Alles'),
};

export const ACCESS_HINTS: Record<AccessLevel, string> = {
  read: msgid('Liest alles, was die API ausgibt. Ändert nichts.'),
  proxy: msgid('Ziele, TCP, Gruppen, Zertifikate und ihre Läufe, lesen und ändern.'),
  all: msgid('Auch Einstellungen, Updates, Sicherung und Protokoll.'),
};

/** `proxy`: gehört zu einem Ziel. `system`: alles andere. */
export type AccessArea = 'proxy' | 'system';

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
  '/api/internal/haproxy/services/[id]': { GET: read('proxy'), PATCH: write('proxy'), DELETE: write('proxy') },
  '/api/internal/haproxy/streams': { GET: read('proxy'), POST: write('proxy') },
  '/api/internal/haproxy/streams/[id]': { GET: read('proxy'), PATCH: write('proxy'), DELETE: write('proxy') },
  '/api/internal/haproxy/scopes': { GET: read('proxy'), POST: write('proxy'), DELETE: write('proxy') },
  '/api/internal/haproxy/runs': { GET: read('proxy') },
  '/api/internal/haproxy/runs/[id]': { GET: read('proxy') },
  '/api/internal/haproxy/certificates': { GET: read('proxy'), DELETE: write('proxy') },
  '/api/internal/haproxy/certificates/issue': { POST: write('proxy') },
  '/api/internal/haproxy/certificate-authorities': { GET: read('proxy'), POST: write('proxy'), DELETE: write('proxy') },
  '/api/internal/haproxy/target-check': { GET: read('proxy') },
  // Welche Zonen angebunden sind: davon hängt ab, ob ein Ziel seinen DNS-Eintrag bekommt.
  '/api/internal/dns/zones': { GET: read('proxy') },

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
  switch (level) {
    case 'all':
      return true;
    case 'read':
      return !need.write;
    case 'proxy':
      return need.area === 'proxy';
  }
}

/** Was der Aufrufer liest. Mit Grund: sein Key ist echt, und sonst sucht er den Fehler beim Schlüssel. */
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
