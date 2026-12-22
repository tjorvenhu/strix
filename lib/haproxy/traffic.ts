import { ApiError } from '../api';
import { getSSHConfig, localServer } from '../helpers';
import { lookupCountry } from '../geoip/format';
import { geoipTable } from '../geoip/store';
import { msg, msgid } from '../i18n';
import { sshExec } from '../ssh';
import type { Server } from '../types';
import {
  analyseCommand,
  discoverCommand,
  parseAnalysis,
  parseDiscovery,
  NO_COUNTRY,
  type AccessLogStats,
  type AnalyseOptions,
  type LogSource,
  type TrafficFilter,
} from './access-log';
import { parseLogOutput } from './log-view';
import { rejectionOf } from './rejections';
import { rejectionContext, SCAN_LINES } from './rejections-read';
import { addressInNetwork } from '../geoip/networks';
import type { TrafficDetail } from './traffic-detail';

/**
 * Das Access-Log auswerten: für die Übersicht der Statistik und für die Einzelheiten zu
 * einer Adresse, einem Land, einem Status und so weiter.
 *
 * Die Kommandos und das Zerlegen stehen in `./access-log.ts`, hier laufen sie.
 */

const PROBE_MS = 120_000;

/** Meldung für „es gibt kein Log": eine Auskunft, keine Null. */
export const NO_LOG = msgid(
  'Es wurde kein HAProxy-Log gefunden. Strix schreibt das Log des HAProxy-Containers nach /var/log/haproxy/haproxy.log mit. Liegt dort nichts, hat HAProxy noch keine Anfrage protokolliert oder läuft nicht.'
);

export async function analyseLog(
  server: Server,
  options: Omit<AnalyseOptions, 'source'>
): Promise<{ source: LogSource; stats: AccessLogStats | null }> {
  const ssh = await getSSHConfig(server);
  const source = parseDiscovery((await sshExec(ssh, discoverCommand(), 30_000)).stdout);
  if (source.kind === 'none') return { source, stats: null };
  const result = await sshExec(ssh, analyseCommand({ ...options, source }), PROBE_MS);
  return { source, stats: parseAnalysis(result.stdout) };
}

/**
 * Welche Adressen zu einem Land gehören. Das weiß nur die Länder-Tabelle hier und nicht
 * awk: ein eigener Lauf über dieselben Zeilen holt die Adressen, danach geht die Auswahl
 * als Liste mit. Es sind die häufigsten (`IP_LIMIT`), dieselben wie in der Übersicht.
 *
 * Kurz gemerkt: wer sich durch ein Land klickt, löst sonst jeden Lauf doppelt aus.
 */
const IPS_MS = 60_000;
const recentIps = new Map<string, { at: number; ips: string[] }>();

async function ipsOfCountry(server: Server, backend: string | undefined, country: string): Promise<string[]> {
  const key = backend ?? '';
  let known = recentIps.get(key);
  if (!known || Date.now() - known.at > IPS_MS) {
    const { stats } = await analyseLog(server, { backend });
    known = { at: Date.now(), ips: (stats?.ips ?? []).map((entry) => entry.key) };
    for (const [other, entry] of recentIps) if (Date.now() - entry.at > IPS_MS) recentIps.delete(other);
    recentIps.set(key, known);
  }
  const table = await geoipTable();
  return known.ips.filter((ip) => (lookupCountry(table, ip) ?? NO_COUNTRY) === country);
}

/** Alles zu dem, was der Filter übrig lässt. Ein leerer Filter heißt: alle Zugriffe. */
export async function readTrafficDetail(filter: TrafficFilter): Promise<TrafficDetail> {
  const server = localServer();
  const { backend, country, ...rest } = filter;
  const ips = country ? await ipsOfCountry(server, backend, country) : undefined;
  // Eine Adresse kommt auch aus der Liste der Abgewiesenen, und die reicht 24 Stunden zurück.
  const lines = filter.ip ? SCAN_LINES : undefined;
  const { stats } = await analyseLog(server, { backend, filter: rest, ips, detail: true, lines });
  if (!stats) throw new ApiError(msg(NO_LOG), 409);

  const [table, context] = await Promise.all([geoipTable(), rejectionContext()]);
  const { protection } = context;
  const blockedBy = filter.ip
    ? protection?.blockedIps.find((network) => addressInNetwork(filter.ip!, network))
    : protection?.blockedCountries.find((code) => code === country);
  const withCountry = stats.ips.map((entry) => ({ ...entry, country: lookupCountry(table, entry.key) }));
  const countries = new Map<string, number>();
  for (const entry of withCountry) {
    const code = entry.country ?? NO_COUNTRY;
    countries.set(code, (countries.get(code) ?? 0) + entry.count);
  }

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
    uniqueIps: stats.uniqueIps,
    uniquePaths: stats.uniquePaths,
    ips: withCountry,
    countries: table
      ? [...countries].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count)
      : null,
    backends: stats.backends.map((entry) => ({
      key: entry.backend,
      count: entry.requests,
      errors: entry.http4xx + entry.http5xx,
    })),
    paths: stats.paths.map(({ key, count }) => {
      const cut = key.indexOf('\t');
      return { backend: key.slice(0, cut), key: key.slice(cut + 1), count };
    }),
    statusCodes: stats.statusCodes,
    methods: stats.methods,
    entries: parseLogOutput(stats.rawLines.join('\n')).flatMap((entry) =>
      entry.kind === 'request' ? [{ ...entry, rejection: rejectionOf(entry, context) }] : []
    ),
    blockedBy: blockedBy ?? null,
  };
}
