import { ApiError } from '../api';
import { readRoundWindow } from '../db/metrics-query';
import { getSSHConfig, localServer } from '../helpers';
import { lookupCountry } from '../geoip/format';
import { networkKinds } from '../geoip/network-kinds';
import { kindTable } from '../geoip/network-kinds-store';
import { lookupOperator } from '../geoip/operators';
import { geoipTable, operatorTable } from '../geoip/store';
import { msg, msgid } from '../i18n';
import { sshExec } from '../ssh';
import {
  analyseCommand,
  byMinute,
  discoverCommand,
  parseAnalysis,
  parseDiscovery,
  readTimeFilter,
  NO_COUNTRY,
  type AccessLogStats,
  type AnalyseOptions,
  type BackendTraffic,
  type Counted,
  type LogSource,
  type TrafficFilter,
} from './access-log';
import { parseLogOutput } from './log-view';
import { addressStanding } from './address-standing';
import { targetHosts, withHosts } from './target-hosts';
import { rejectionOf } from './rejections';
import { rejectionContext, SCAN_LINES } from './rejections-read';
import { addressInNetwork } from '../geoip/networks';
import { refusesCountry } from './countries';
import type { TrafficDetail } from './traffic-detail';

/**
 * Das Access-Log auswerten: für die Übersicht der Statistik und für die Einzelheiten zu
 * einer Adresse, einem Land, einem Status und so weiter.
 *
 * Die Kommandos und das Zerlegen stehen in `./access-log.ts`, hier laufen sie.
 */

const PROBE_MS = 120_000;

/** Meldung für „es gibt kein Log": eine Auskunft, keine Null. */
const NO_LOG = msgid(
  'Es wurde kein HAProxy-Log gefunden. Strix schreibt das Log des HAProxy-Containers nach /var/log/haproxy/haproxy.log mit. Liegt dort nichts, hat HAProxy noch keine Anfrage protokolliert oder läuft nicht.'
);

interface Analysis {
  source: LogSource;
  stats: AccessLogStats | null;
}

async function analyseLog(options: Omit<AnalyseOptions, 'source'>): Promise<Analysis> {
  const ssh = await getSSHConfig(localServer());
  const source = parseDiscovery((await sshExec(ssh, discoverCommand(), 30_000)).stdout);
  if (source.kind === 'none') return { source, stats: null };
  const result = await sshExec(ssh, analyseCommand({ ...options, source }), PROBE_MS);
  return { source, stats: parseAnalysis(result.stdout) };
}

/**
 * Die letzten Auswertungen ohne Filter, je Dienst eine.
 *
 * Ein Lauf über das ganze Log dauert Sekunden. Wer die Statistik öffnet, sieht deshalb sofort
 * die letzte, mit ihrem Zeitstempel, und die Seite holt danach leise eine neue. Älter als
 * `KEEP_MS` gilt sie nicht mehr: dann wäre sie keine Auskunft über jetzt.
 */
const KEEP_MS = 60 * 60_000;
const KEEP_MAX = 20;

interface Kept extends Analysis {
  at: number;
}

const kept = new Map<string, Kept>();
const running = new Map<string, Promise<Kept>>();

/** Eine Auswertung, die höchstens `maxAgeMs` alt ist. Läuft schon eine, bekommt jeder deren Ergebnis. */
async function recentAnalysis(backend: string | undefined, maxAgeMs: number): Promise<Kept> {
  const key = backend ?? '';
  const known = kept.get(key);
  if (known && Date.now() - known.at <= maxAgeMs) return known;

  let run = running.get(key);
  if (!run) {
    run = analyseLog({ backend })
      .then((analysis) => {
        const entry = { ...analysis, at: Date.now() };
        // Neu eingereiht: weg fällt, was am längsten niemand ausgewertet hat.
        kept.delete(key);
        kept.set(key, entry);
        for (const old of kept.keys()) {
          if (kept.size <= KEEP_MAX) break;
          kept.delete(old);
        }
        return entry;
      })
      .finally(() => running.delete(key));
    running.set(key, run);
  }
  return run;
}

const IP_ROWS = 50;
const PATH_ROWS = 25;

export interface TrafficOverview {
  /** Wann das Log gelesen wurde. */
  collectedAt: string;
  /** Ob es ein Log gibt. Ohne ist alles darunter leer, und das heißt unbekannt, nicht null. */
  logFound: boolean;
  lines: number;
  parsed: number;
  uniqueIps: number;
  from: string | null;
  to: string | null;
  countries: { code: string; count: number }[];
  /**
   * Welcher Anteil der Anfragen in der Länderverteilung steckt. Die Adressliste ist gekappt
   * (`IP_LIMIT`), ohne diese Zahl behauptete die Verteilung eine Vollständigkeit, die sie nicht hat.
   */
  countryCoverage: number | null;
  geoipAvailable: boolean;
  ips: (Counted & { country: string | null })[];
  paths: Counted[];
  statusCodes: Counted[];
  methods: Counted[];
  hours: AccessLogStats['hours'];
  backends: BackendTraffic[];
}

/**
 * Wer auf den Reverse-Proxy zugreift: Adressen, Länder, Pfade, Statuscodes.
 *
 * An den Browser gehen fünfzig Adressen und nicht die dreitausend, aus denen die Länder
 * gerechnet werden: eine Liste aller Besucher muss nicht in einem Tab liegen, damit ein
 * Balkendiagramm daraus wird. Wer sie sehen will, öffnet sie ausdrücklich (`readTrafficDetail`).
 */
export async function readTrafficOverview(options: { backend?: string; fresh?: boolean }): Promise<TrafficOverview> {
  const { stats, source, at } = await recentAnalysis(options.backend, options.fresh ? 0 : KEEP_MS);
  const table = await geoipTable();
  const ips = (stats?.ips ?? []).map((entry) => ({ ...entry, country: lookupCountry(table, entry.key) }));
  const parsed = stats?.parsed ?? 0;
  const covered = ips.reduce((sum, entry) => sum + entry.count, 0);

  return {
    collectedAt: new Date(at).toISOString(),
    logFound: source.kind !== 'none',
    lines: stats?.lines ?? 0,
    parsed,
    uniqueIps: stats?.uniqueIps ?? 0,
    from: stats?.from ?? null,
    to: stats?.to ?? null,
    countries: byCountry(ips)
      .filter(({ key }) => key !== NO_COUNTRY)
      .map(({ key, count }) => ({ code: key, count })),
    countryCoverage: parsed > 0 ? covered / parsed : null,
    geoipAvailable: table !== null,
    ips: ips.slice(0, IP_ROWS),
    paths: (stats?.paths ?? []).slice(0, PATH_ROWS),
    statusCodes: stats?.statusCodes ?? [],
    methods: stats?.methods ?? [],
    hours: stats?.hours ?? [],
    backends: stats?.backends ?? [],
  };
}

function byCountry(ips: readonly (Counted & { country: string | null })[]): Counted[] {
  const counts = new Map<string, number>();
  for (const entry of ips) {
    const code = entry.country ?? NO_COUNTRY;
    counts.set(code, (counts.get(code) ?? 0) + entry.count);
  }
  return [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
}

/**
 * Welche Adressen zu einem Land gehören. Das weiß nur die Länder-Tabelle hier und nicht
 * awk: die Adressen kommen aus der Auswertung ohne Filter, danach geht die Auswahl als Liste
 * mit. Es sind die häufigsten (`IP_LIMIT`), dieselben wie in der Übersicht.
 */
const IPS_MS = 60_000;

async function ipsOfCountry(backend: string | undefined, country: string, window?: LogWindow): Promise<string[]> {
  const [{ stats }, table] = await Promise.all([
    window ? analyseLog({ backend, window }) : recentAnalysis(backend, IPS_MS),
    geoipTable(),
  ]);
  return (stats?.ips ?? []).map((entry) => entry.key).filter((ip) => (lookupCountry(table, ip) ?? NO_COUNTRY) === country);
}

type LogWindow = NonNullable<AnalyseOptions['window']>;

/** Welche Zeilen des Logs zu einem Punkt im Diagramm gehören. */
async function logWindow(time: string): Promise<LogWindow> {
  const { source, from, to } = readTimeFilter(time);
  const rounds = source === 'rounds' ? await readRoundWindow(from, to) : null;
  // Das Log rechnet in Sekunden: `from` gehört dazu, `to` nicht mehr.
  return rounds ?? { after: from - 1000, until: to - 1000 };
}

/** Alles zu dem, was der Filter übrig lässt. Ein leerer Filter heißt: alle Zugriffe. */
export async function readTrafficDetail(filter: TrafficFilter): Promise<TrafficDetail> {
  const { backend, country, time, ...rest } = filter;
  const window = time ? await logWindow(time) : undefined;
  const ips = country ? await ipsOfCountry(backend, country, window) : undefined;
  // Eine Adresse kommt auch aus der Liste der Abgewiesenen, und die reicht 24 Stunden zurück.
  const lines = filter.ip ? SCAN_LINES : undefined;
  const { stats } = await analyseLog({ backend, filter: rest, ips, detail: true, lines: window ? undefined : lines, window });
  if (!stats) throw new ApiError(msg(NO_LOG), 409);

  const [table, operators, kinds, [context, standing], hosts] = await Promise.all([
    geoipTable(),
    filter.ip ? operatorTable() : null,
    filter.ip ? kindTable() : {},
    rejectionContext().then(async (context) => [context, filter.ip ? await addressStanding(filter.ip, context) : null] as const),
    targetHosts(),
  ]);
  const { protection } = context;
  const blockedBy = filter.ip
    ? protection?.blockedIps.find((network) => addressInNetwork(filter.ip!, network))
    : country && country !== NO_COUNTRY && protection && refusesCountry(protection, country)
      ? country
      : null;
  const withCountry = stats.ips.map((entry) => ({ ...entry, country: lookupCountry(table, entry.key) }));
  const sum = (key: 'http2xx' | 'http3xx' | 'http4xx' | 'http5xx' | 'httpOther') =>
    stats.backends.reduce((total, entry) => total + entry[key], 0);

  return {
    collectedAt: new Date().toISOString(),
    lines: stats.lines,
    requests: stats.parsed,
    bytes: stats.bytes,
    avgMs: stats.avgMs,
    from: stats.from,
    to: stats.to,
    firstSeen: stats.firstSeen,
    lastSeen: stats.lastSeen,
    classes: {
      http2xx: sum('http2xx'),
      http3xx: sum('http3xx'),
      http4xx: sum('http4xx'),
      http5xx: sum('http5xx'),
      httpOther: sum('httpOther'),
    },
    hours: stats.hours,
    byMinute: window !== undefined && byMinute(window),
    logStart: window && stats.logStart && Date.parse(stats.logStart) > window.after ? stats.logStart : null,
    uniqueIps: stats.uniqueIps,
    uniquePaths: stats.uniquePaths,
    ips: withCountry,
    countries: table ? byCountry(withCountry) : null,
    backends: stats.backends.map((entry) => ({
      key: entry.backend,
      count: entry.requests,
      errors: entry.http4xx + entry.http5xx,
    })),
    paths: stats.paths.map(({ key, count }) => {
      const cut = key.indexOf('\t');
      const backend = key.slice(0, cut);
      return { backend, host: hosts.get(backend) ?? null, key: key.slice(cut + 1), count };
    }),
    statusCodes: stats.statusCodes,
    methods: stats.methods,
    entries: withHosts(parseLogOutput(stats.rawLines.join('\n')), hosts).flatMap((entry) =>
      entry.kind === 'request' ? [{ ...entry, rejection: rejectionOf(entry, context) }] : []
    ),
    blockedBy: blockedBy ?? null,
    standing,
    origin: filter.ip
      ? {
          country: lookupCountry(table, filter.ip),
          operator: lookupOperator(operators, filter.ip),
          kinds: networkKinds(kinds, filter.ip),
        }
      : null,
  };
}
