/**
 * Warum eine Anfrage abgewiesen wurde.
 *
 * HAProxy schreibt den Grund nur bei den Schutzregeln ins Log (`{liste}`, `{netz}`,
 * `{muster}`, `{sperre}`, siehe `shieldLines`). Alles andere ergibt sich aus dem Ende der Sitzung (`P`:
 * eine Regel lehnte ab, `L`: HAProxy antwortete selbst, `S`: das Ziel) zusammen mit dem, was
 * gerade eingestellt ist. Wurde seither etwas umgestellt, kann der Grund ein anderer gewesen
 * sein: die Zeile sagt dann, was heute zutrifft.
 *
 * Rein: Fenster, Route und Tests teilen sich die Datei.
 */

import { addressInNetwork } from '../geoip/networks';
import { msgid } from '../i18n/translate';
import type { AccessProtection } from './config';
import { refusesAddress, type CountryRule } from './countries';
import type { RequestEntry } from './log-view';
import { isFreePath, PROBE_PATTERNS } from './shield';
import { ACCESS_BACKEND } from './user-lock';

export type RejectionKind =
  | 'blocked-ip'
  | 'blocked-country'
  | 'target-country'
  | 'list'
  | 'origin'
  | 'pattern'
  | 'ban'
  | 'rate'
  | 'bot'
  | 'login'
  | 'admin-only'
  | 'denied-path'
  | 'no-site'
  | 'proxy'
  | 'app'
  | 'paused'
  | 'target-down'
  | 'target-slow';

export interface Rejection {
  kind: RejectionKind;
  /** Was genau traf: der Eintrag der Sperre, das Land, das Stück der Anfrage. */
  match: string | null;
}

export interface RejectionContext {
  protection: AccessProtection | null;
  /** Ob es Ziele gibt, die nur für bestimmte Adressen offen sind, und solche mit Bot-Prüfung. */
  adminOnly: boolean;
  bot: boolean;
  /** „Nur melden“: ein Treffer der Muster steht im Log, abgelehnt hat dann etwas anderes. */
  probesLogged: boolean;
  /** Ob Sperrlisten eingeschaltet sind. */
  lists: boolean;
  /** Ziele mit Passwortabfrage: deren Seite kommt mit 403, abgewiesen ist damit niemand. */
  passwordTargets: ReadonlySet<string>;
  /** Ob die Anfrage auf einen Pfad ging, den ihr Ziel immer sperrt (`lock-exceptions.ts`). */
  deniedPath: (entry: RequestEntry) => boolean;
  countryOf: (ip: string) => string | null;
  /** Die Länderregeln einzelner Ziele, je Backend. */
  countryRules: ReadonlyMap<string, CountryRule>;
}

export const REJECTION_LABELS: Record<RejectionKind, string> = {
  'blocked-ip': msgid('Adresse gesperrt'),
  'blocked-country': msgid('Land gesperrt'),
  'target-country': msgid('Land an diesem Ziel gesperrt'),
  list: msgid('Steht auf einer Sperrliste'),
  origin: msgid('Kommt aus VPN oder Rechenzentrum'),
  pattern: msgid('Angriffsmuster erkannt'),
  ban: msgid('Auf Zeit gesperrt'),
  rate: msgid('Zu viele Anfragen'),
  bot: msgid('Bot-Prüfung nicht gelöst'),
  login: msgid('Nicht angemeldet'),
  'admin-only': msgid('Nur für bestimmte Adressen'),
  'denied-path': msgid('Gesperrter Pfad'),
  'no-site': msgid('Unbekannte Domain'),
  proxy: msgid('Von HAProxy abgelehnt'),
  app: msgid('Von der Anwendung abgelehnt'),
  paused: msgid('Ziel pausiert'),
  'target-down': msgid('Ziel nicht erreichbar'),
  'target-slow': msgid('Ziel antwortet zu langsam'),
};

/** Womit sich der Grund aus der Welt schaffen lässt: eine Ausnahme von den Schutzregeln oder
 *  das Aufheben einer Sperre. Für die übrigen gibt es hier nichts zu tun. */
export const FIXES: Partial<Record<RejectionKind, 'exception' | 'unblock'>> = {
  'blocked-ip': 'unblock',
  'blocked-country': 'unblock',
  list: 'exception',
  origin: 'exception',
  pattern: 'exception',
  ban: 'exception',
  bot: 'exception',
};

const compiled = (kind: keyof typeof PROBE_PATTERNS) =>
  // POSIX-Klassen kennt JavaScript nicht, HAProxy (PCRE) schon.
  PROBE_PATTERNS[kind].map((pattern) => new RegExp(pattern.replaceAll('[[:space:]]', '\\s'), 'i'));
const PATHS = compiled('paths');
const QUERIES = compiled('queries');

function decoded(text: string): string {
  try {
    return decodeURIComponent(text.replaceAll('+', ' '));
  } catch {
    return text;
  }
}

/** Das Stück der Anfrage, das ein Muster traf. `null`: es war das Programm, das sich nannte. */
export function patternMatch(request: string | null): string | null {
  if (!request) return null;
  const cut = request.indexOf('?');
  const path = decoded(cut === -1 ? request : request.slice(0, cut));
  const query = cut === -1 ? '' : decoded(request.slice(cut + 1));
  for (const pattern of PATHS) {
    const hit = pattern.exec(path);
    if (hit) return hit[0].slice(0, 60);
  }
  for (const pattern of QUERIES) {
    const hit = pattern.exec(query);
    if (hit) return hit[0].trim().slice(0, 60);
  }
  return null;
}

export function rejectionOf(entry: RequestEntry, context: RejectionContext): Rejection | null {
  const { status } = entry;
  if (status === null || status < 400) return null;
  const by = entry.termination[0];
  const own = by === 'P' || by === 'L';
  if (entry.backend === ACCESS_BACKEND) return { kind: 'login', match: null };

  if (!own) {
    if (entry.server !== null && (status === 401 || status === 403 || status === 429)) return { kind: 'app', match: null };
    if (status === 503 && by !== '-') return { kind: 'target-down', match: null };
    if (status === 502 && by !== '-') return { kind: 'target-down', match: null };
    if (status === 504) return { kind: 'target-slow', match: null };
    return null;
  }

  if (status === 403) {
    // Eine Seite mit 403 schickt nur die Passwortabfrage oder die Bot-Prüfung. Gibt es keine
    // Prüfung, war es eine Abfrage, die inzwischen weg ist.
    if (by === 'L') {
      const asked = context.passwordTargets.has(entry.backend ?? '') || !context.bot;
      return { kind: asked ? 'login' : 'bot', match: null };
    }
    const entryIp = context.protection?.blockedIps.find((network) => addressInNetwork(entry.clientIp, network));
    if (entryIp) return { kind: 'blocked-ip', match: entryIp };
    if (entry.mark === 'liste') return { kind: 'list', match: null };
    if (entry.mark === 'netz') return { kind: 'origin', match: null };
    if (entry.mark === 'sperre') return { kind: 'ban', match: null };
    const reported = entry.mark === 'muster' && context.probesLogged;
    if (entry.mark === 'muster' && !reported) return { kind: 'pattern', match: patternMatch(entry.path) };
    const country = context.countryOf(entry.clientIp);
    if (context.protection && refusesAddress(context.protection, entry.clientIp, country)) return { kind: 'blocked-country', match: country };
    // Die Regel eines Ziels steht in seinem Backend, das Log nennt es also.
    const rule = entry.backend === null ? undefined : context.countryRules.get(entry.backend);
    if (rule && refusesAddress(rule, entry.clientIp, country)) return { kind: 'target-country', match: country };
    if (context.deniedPath(entry)) return { kind: 'denied-path', match: null };
    // Der gemeldete Treffer überschreibt den Vermerk der Sperrliste: sie kann es auch gewesen sein.
    if (reported && context.lists) return { kind: context.adminOnly ? 'proxy' : 'list', match: null };
    return { kind: context.adminOnly ? 'admin-only' : 'proxy', match: null };
  }
  if (status === 429) return { kind: 'rate', match: null };
  if (status === 401) return { kind: 'login', match: null };
  if (status === 503) return { kind: by === 'L' ? 'paused' : 'target-down', match: null };
  if (status === 404) return { kind: 'no-site', match: null };
  return { kind: 'proxy', match: null };
}

/** Der Anfang des Pfads, den eine Ausnahme vorschlägt: ohne Parameter und nur, was in eine Regel darf. */
export function exceptionPath(request: string | null): string {
  const path = (request ?? '').split('?')[0];
  return path !== '/' && isFreePath(path) ? path : '';
}

/** Dieselbe Adresse aus demselben Grund, zusammengefasst. */
export interface RejectionGroup extends Rejection {
  ip: string;
  country: string | null;
  count: number;
  /** Die jüngste Anfrage. */
  last: string | null;
  /** Die jüngsten verschiedenen Pfade, höchstens drei. */
  paths: { host: string | null; path: string }[];
}

/** Das war niemand, der abgewehrt werden sollte. */
const IGNORED: ReadonlySet<RejectionKind> = new Set(['app', 'login', 'no-site', 'paused', 'target-down', 'target-slow']);

/** `entries` neueste zuerst. Was die Anwendung oder ein ausgefallenes Ziel war, gehört nicht dazu. */
export function groupRejections(entries: readonly RequestEntry[], context: RejectionContext): RejectionGroup[] {
  const groups = new Map<string, RejectionGroup>();
  for (const entry of entries) {
    const reason = rejectionOf(entry, context);
    if (!reason || IGNORED.has(reason.kind)) continue;
    const key = `${reason.kind} ${entry.clientIp}`;
    let group = groups.get(key);
    if (!group) {
      group = { ...reason, ip: entry.clientIp, country: context.countryOf(entry.clientIp), count: 0, last: entry.time, paths: [] };
      groups.set(key, group);
    }
    group.count++;
    group.match ??= reason.match;
    const { host, path } = entry;
    if (path && group.paths.length < 3 && !group.paths.some((known) => known.path === path && known.host === host)) {
      group.paths.push({ host, path });
    }
  }
  return [...groups.values()];
}

export interface RejectionSummary {
  total: number;
  /** Wie viele verschiedene Adressen. */
  addresses: number;
  /** Je Stunde ein Wert, die älteste zuerst, auch die ohne Absage. */
  hours: { at: string; count: number }[];
  /** Die Gründe, der häufigste zuerst. */
  reasons: { kind: RejectionKind; count: number }[];
  groups: RejectionGroup[];
}

const HOUR_MS = 3_600_000;

/** Gruppen, Summen und Verlauf aus denselben Zeilen. `from`: Beginn der ersten Stunde. */
export function summariseRejections(
  entries: readonly RequestEntry[],
  context: RejectionContext,
  from: number,
  hours: number
): RejectionSummary {
  const counts = new Array<number>(hours).fill(0);
  const counted = entries.filter((entry) => {
    const reason = rejectionOf(entry, context);
    return reason !== null && !IGNORED.has(reason.kind);
  });
  for (const entry of counted) {
    const index = entry.time ? Math.floor((Date.parse(entry.time) - from) / HOUR_MS) : -1;
    if (index >= 0 && index < hours) counts[index]++;
  }
  const groups = groupRejections(counted, context);
  const reasons = new Map<RejectionKind, number>();
  for (const group of groups) reasons.set(group.kind, (reasons.get(group.kind) ?? 0) + group.count);
  return {
    total: counted.length,
    addresses: new Set(groups.map((group) => group.ip)).size,
    hours: counts.map((count, index) => ({ at: new Date(from + index * HOUR_MS).toISOString(), count })),
    reasons: [...reasons].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count),
    groups,
  };
}
