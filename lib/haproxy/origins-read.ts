/** Die Auswertung zu `origins.ts` aus dem Log, mit Land und Betreiber zu den häufigsten Adressen. */

import { lookupCountry } from '../geoip/format';
import { kindsStatus, kindTable } from '../geoip/network-kinds-store';
import type { NetworkKind } from '../geoip/network-sources';
import { lookupOperator, type Operator } from '../geoip/operators';
import { geoipTable, operatorTable } from '../geoip/store';
import { HAPROXY_LOG_FILE } from '../haproxy-log';
import { getSSHConfig, localServer } from '../helpers';
import { sshExec } from '../ssh';
import { awkCommand, logTail } from './access-log';
import { blockEntry } from './blocklists';
import { groupOf, groupOrigins, parseSeen, type OriginGroup, type OriginRow, type SeenAddress } from './origins';
import { parseCoverage, SCAN_LINES } from './rejections-read';

const HOURS = 24;
/** Mehr verschiedene Adressen führt niemand auf. Die mit den meisten Anfragen zuerst. */
const MAX_ADDRESSES = 100_000;
/** Die Seite fragt im Takt, und das Log ist lang. */
const CACHE_MS = 60_000;

/** Felder: 1 Zeitpunkt, 3 Adresse mit Port, 8 Status, 12 Ende der Sitzung (`P`, `L`: HAProxy antwortete selbst). */
const AWK_PROGRAM = `
NR == 1 { first = $1 }
$1 < ENVIRON["STRIX_SINCE"] { next }
# Eine TCP-Weiterleitung schreibt in dieselbe Datei, mit drei statt fünf Zeiten.
$8 !~ /^[1-5][0-9][0-9]$/ || split($7, times, "/") != 5 { next }
{
  ip = $3; sub(/:[0-9]+$/, "", ip)
  if (!(ip in seen) && known++ >= ${MAX_ADDRESSES}) next
  seen[ip]++
  if (($8 == 403 || $8 == 429) && $12 ~ /^[PL]/) refused[ip]++
}
END {
  print first, NR, 0
  for (ip in seen) print seen[ip], refused[ip] + 0, ip
}`;

export function originsCommand(file: string, since: string): string {
  // Die erste Zeile bleibt vorn, sortiert wird nur, was danach kommt.
  const awk = awkCommand({ LC_ALL: 'C', STRIX_SINCE: since }, [AWK_PROGRAM]);
  return `${logTail(file, SCAN_LINES, since)} | { ${awk}; } | { IFS= read -r head; printf '%s\\n' "$head"; LC_ALL=C sort -rn; }`;
}

export interface OriginAddress extends SeenAddress {
  country: string | null;
  operator: Operator | null;
}

export interface OriginsView {
  /** Ab wann gezählt wurde. */
  since: string;
  /** Ob das Log die vollen 24 Stunden abdeckt. */
  complete: boolean;
  /** 0: es gibt kein Log, und wer kam, ist unbekannt. */
  scanned: number;
  addresses: number;
  requests: number;
  groups: (Omit<OriginRow, 'top'> & { top: OriginAddress[] })[];
  /** Listen, die noch nie geholt wurden: ihre Besucher stehen unter `other`. */
  missing: NetworkKind[];
}

/** Private und besondere Adressen: dieselbe Grenze wie bei den Sperrlisten. */
const isLocal = (ip: string) => blockEntry(ip) === null;

async function read(): Promise<OriginsView> {
  const from = Date.now() - HOURS * 3_600_000;
  const since = `${new Date(from).toISOString().slice(0, 19)}Z`;
  const [output, table, countries, operators, status] = await Promise.all([
    sshExec(await getSSHConfig(localServer()), originsCommand(HAPROXY_LOG_FILE, since), 30_000),
    kindTable(),
    geoipTable(),
    operatorTable(),
    kindsStatus(),
  ]);
  const [head = '', ...lines] = output.stdout.split('\n');
  const { since: start, complete, scanned } = parseCoverage(head, from);
  const seen = parseSeen(lines);
  return {
    since: start,
    complete,
    scanned,
    addresses: seen.length,
    requests: seen.reduce((sum, entry) => sum + entry.requests, 0),
    groups: groupOrigins(seen, table, isLocal).map((row) => ({
      ...row,
      top: row.top.map((entry) => ({ ...entry, country: lookupCountry(countries, entry.ip), operator: lookupOperator(operators, entry.ip) })),
    })),
    missing: (Object.keys(status.lists) as NetworkKind[]).filter((kind) => status.lists[kind] === null),
  };
}

let cached: { at: number; view: Promise<OriginsView> } | null = null;

export function readOrigins(): Promise<OriginsView> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.view;
  const entry = { at: Date.now(), view: read() };
  cached = entry;
  entry.view.catch(() => {
    if (cached === entry) cached = null;
  });
  return entry.view;
}

/** Wo der Fragende selbst steht: damit niemand sperrt, worüber er gerade kommt. */
export async function originOf(ip: string | null): Promise<{ ip: string; group: OriginGroup } | null> {
  return ip ? { ip, group: groupOf(await kindTable(), ip, isLocal) } : null;
}
