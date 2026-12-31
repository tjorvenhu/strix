/**
 * Die abgewiesenen Anfragen der letzten 24 Stunden aus dem Log, mit dem Grund aus der
 * Konfiguration (`rejections.ts`). Übersicht, Schutzregeln, API und MCP nehmen dieselbe
 * Auswertung: zwei Zählweisen hießen zwei Zahlen für dieselbe Frage.
 */

import fs from 'node:fs/promises';
import { lookupCountry } from '../geoip/format';
import { geoipTable } from '../geoip/store';
import { getSSHConfig, localServer } from '../helpers';
import { sshExec } from '../ssh';
import { awkCommand, logTail } from './access-log';
import { HAPROXY_CFG, ownsDomain, parseGlobalSettings, parseHaproxyConfig, protectionActive } from './config';
import { hasCountries } from './countries';
import { HAPROXY_LOG_FILE } from '../haproxy-log';
import { addressInNetwork } from '../geoip/networks';
import { listShieldHits } from './bans';
import { deniedPathTest } from './lock-exceptions';
import { parseLogOutput, type RequestEntry } from './log-view';
import { needsBot } from './shield';
import { summariseRejections, type RejectionContext, type RejectionSummary } from './rejections';

/** Obergrenze an Arbeit: mehr Zeilen liest niemand, auch wenn 24 Stunden mehr hätten. */
export const SCAN_LINES = 500_000;
/** So viele Absagen werden einzeln angesehen, die jüngsten zuerst. */
const KEEP_LINES = 20_000;
const MAX_GROUPS = 200;
const HOUR_MS = 3_600_000;
const REJECTION_HOURS = 24;
/** Übersicht, Seite und mehrere Fenster fragen im Takt: einmal lesen genügt allen. */
const CACHE_MS = 10_000;

/**
 * Alles, was HAProxy selbst mit 403 oder 429 beantwortete (`P` oder `L` am Ende der Sitzung).
 * Die erste Zeile der Ausgabe nennt, ab wann das Log reicht und wie viel gelesen wurde.
 *
 * Eine Seite mit 403 (`L`) bekommt auch, wer die Bot-Prüfung gleich darauf löst oder das
 * Passwort eintippt. Kam dieselbe Adresse danach durch, fällt die Zeile weg.
 *
 * Felder: 1 Zeitpunkt, 3 Adresse mit Port, 8 Status, 12 Ende der Sitzung.
 */
const AWK_PROGRAM = `
NR == 1 { first = $1 }
$1 < ENVIRON["STRIX_SINCE"] { next }
($8 == 403 || $8 == 429) && $12 ~ /^[PL]/ {
  slot = n++ % keep
  ring[slot] = $0; at[slot] = NR; who[slot] = ""
  if ($12 ~ /^L/) { ip = $3; sub(/:[0-9]+$/, "", ip); who[slot] = ip; asked[ip] = 1 }
  next
}
$12 ~ /^-/ && $8 < 400 {
  ip = $3; sub(/:[0-9]+$/, "", ip)
  if (ip in asked) through[ip] = NR
}
END {
  print first, NR, n + 0
  for (i = (n > keep ? n - keep : 0); i < n; i++) {
    slot = i % keep
    if (who[slot] == "" || through[who[slot]] + 0 < at[slot]) print ring[slot]
  }
}`;

/** Ein eben gedrehtes Log beginnt mitten am Tag: dann kommt der Rest aus der vorigen Datei. */
export function rejectionsCommand(file: string, since: string): string {
  const awk = awkCommand({ LC_ALL: 'C', STRIX_SINCE: since }, ['-v', `keep=${KEEP_LINES}`, AWK_PROGRAM]);
  return `${logTail(file, SCAN_LINES, since)} | { ${awk}; }`;
}

/** Die erste Zeile der Ausgabe: wie weit das Log reicht. `from`: Beginn des gefragten Zeitraums. */
export function parseCoverage(line: string, from: number): Pick<RejectionsView, 'since' | 'complete' | 'scanned' | 'truncated'> {
  const [first = '', scanned = '0', matched = '0'] = line.split(' ');
  const lines = Number(scanned) || 0;
  // Eine Zeile ohne lesbaren Zeitpunkt sagt nicht, dass das Log kürzer ist. Gar keine Zeile
  // sagt, dass niemand weiß, was war.
  const begins = Number.isNaN(Date.parse(first)) ? from : Date.parse(first);
  return {
    since: new Date(Math.max(from, begins)).toISOString(),
    complete: lines > 0 && begins <= from,
    scanned: lines,
    truncated: Number(matched) > KEEP_LINES,
  };
}

export interface RejectionsView extends RejectionSummary {
  /** Ab wann gezählt wurde. Später als vor 24 Stunden, wenn das Log nicht so weit reicht. */
  since: string;
  /** Ob das Log die vollen 24 Stunden abdeckt. */
  complete: boolean;
  /** Wie viele Zeilen durchgesehen wurden. 0: es gibt kein Log, und ob jemand abgewiesen wurde, ist unbekannt. */
  scanned: number;
  /** Es gab mehr Absagen, als einzeln angesehen werden. Die Zahlen sind dann Mindestwerte. */
  truncated: boolean;
  /** Ob überhaupt etwas eingestellt ist, das jemanden abweist. */
  active: boolean;
  /** Wie viele Adressen gerade auf Zeit gesperrt sind. `null`: keine solche Regel, oder unbekannt. */
  banned: number | null;
}

interface Settings extends RejectionContext {
  active: boolean;
  /** Ab wie vielen Treffern die Sperre nach Angriffsmustern greift. */
  banHits: number | null;
  timed: boolean;
}

export async function rejectionContext(): Promise<Settings> {
  const [text, table] = await Promise.all([fs.readFile(HAPROXY_CFG, 'utf8').catch(() => ''), geoipTable()]);
  const { protection, shield } = parseGlobalSettings(text);
  const services = parseHaproxyConfig(text);
  const adminOnly = services.some((service) => service.lockedDomains.length > 0 && !service.passwordLock && !service.userLock);
  const withDenied = services
    .filter((service) => service.deniedPaths.length > 0)
    .map(({ lockedDomains, bypassIps, deniedPaths }) => ({ lockedDomains, bypassIps, denied: deniedPathTest(deniedPaths) }));
  const bot = (shield !== null && needsBot(shield, false)) || services.some((service) => service.botCheck);
  const countryRules = new Map(
    services
      .filter(hasCountries)
      .flatMap(({ id, routes, blockedCountries, allowedCountries }) =>
        [id, ...routes.map((route) => route.backend)].map((backend) => [backend, { blockedCountries, allowedCountries }] as const)
      )
  );
  const blocks = protectionActive(protection) || countryRules.size > 0;
  return {
    protection,
    adminOnly,
    bot,
    probesLogged: shield?.probes === 'log',
    lists: shield !== null && shield.lists.length > 0,
    passwordTargets: new Set(services.filter((service) => service.passwordLock).map((service) => service.id)),
    deniedPath: ({ host, path, clientIp }) =>
      path !== null &&
      withDenied.some(
        (service) =>
          // Eine von Hand geschriebene Grundkonfiguration nennt die Domain im Log vielleicht nicht.
          (host === null || ownsDomain(service.lockedDomains, host)) &&
          !service.bypassIps.some((network) => addressInNetwork(clientIp, network)) &&
          service.denied(path.split('?')[0])
      ),
    countryOf: (ip) => lookupCountry(table, ip),
    countryRules,
    // Nicht lesbar (von Hand geändert) heißt nicht „aus".
    active: adminOnly || withDenied.length > 0 || bot || blocks || shield === null || protection === null || shield.probes === 'block' || shield.guard !== null || shield.lists.length > 0,
    banHits: shield?.ban?.hits ?? null,
    timed: Boolean(shield?.ban || shield?.guard),
  };
}

async function read(): Promise<RejectionsView> {
  // Volle Stunden: die Summe der Balken ist die Zahl darüber.
  const from = (Math.floor(Date.now() / HOUR_MS) - (REJECTION_HOURS - 1)) * HOUR_MS;
  const since = new Date(from).toISOString().replace('.000Z', 'Z');
  const [context, output] = await Promise.all([
    rejectionContext(),
    sshExec(await getSSHConfig(localServer()), rejectionsCommand(HAPROXY_LOG_FILE, since), 30_000),
  ]);
  const cut = output.stdout.indexOf('\n');
  const requests = parseLogOutput(output.stdout.slice(cut + 1)).filter((entry): entry is RequestEntry => entry.kind === 'request');
  const hits = context.timed ? await listShieldHits() : null;
  const summary = summariseRejections(requests, context, from, REJECTION_HOURS);
  return {
    ...summary,
    groups: summary.groups.slice(0, MAX_GROUPS),
    ...parseCoverage(output.stdout.slice(0, Math.max(cut, 0)), from),
    active: context.active,
    banned: hits && hits.filter((hit) => hit.reason === 'behaviour' || (context.banHits !== null && hit.hits >= context.banHits)).length,
  };
}

let cached: { at: number; view: Promise<RejectionsView> } | null = null;

export function readRejections(): Promise<RejectionsView> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.view;
  const view = read();
  const entry = { at: Date.now(), view };
  cached = entry;
  view.catch(() => {
    if (cached === entry) cached = null;
  });
  return view;
}
