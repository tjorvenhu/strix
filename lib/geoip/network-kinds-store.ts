/**
 * Die Listen für `./network-kinds.ts` holen, ablegen und im Speicher halten.
 *
 * Einmal am Tag, mit demselben Schalter wie die Tabellen von DB-IP. Nach außen geht eine Anfrage
 * nach einer Datei, nichts über diese Installation. Scheitert eine Quelle, gilt ihre Liste von
 * gestern weiter.
 */

import { getSingleton, updateDocument } from '../db';
import { readGeoipInfo } from '../db/geoip-query';
import { downloadList } from '../download';
import { parseBlocklist } from '../haproxy/blocklists';
import { COLLECTIONS } from '../types';
import { compileNetworks, NETWORK_KINDS, type KindTable, type NetworkKind } from './network-kinds';
import { packTable, unpackTable } from './pack';
import { readGeoipRefresh } from './store';

const X4B = 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output';

/** `min`: weniger Einträge liefert die Quelle nie, wenn sie gesund ist. */
const SOURCES: Record<NetworkKind, { name: string; urls: string[]; min: number }> = {
  tor: { name: 'Tor-Projekt', urls: ['https://check.torproject.org/torbulkexitlist'], min: 100 },
  vpn: { name: 'X4BNet (VPN)', urls: [`${X4B}/vpn/ipv4.txt`, `${X4B}/vpn/ipv6.txt`], min: 3_000 },
  hosting: { name: 'X4BNet (Rechenzentren)', urls: [`${X4B}/datacenter/ipv4.txt`, `${X4B}/datacenter/ipv6.txt`], min: 10_000 },
};

const ROW = 'network-kinds';
/** Zehn Minuten unter einem Tag: der Scheduler ruft täglich zur selben Minute. */
const REFRESH_AFTER_MS = 24 * 3_600_000 - 10 * 60_000;

export type KindStates = Record<NetworkKind, { at: string; count: number } | null>;

interface KindsRow {
  states: Partial<KindStates>;
  lastError: string | null;
  /** Gepacktes JSON: je Art ihre Einträge. */
  payload: string;
}

type Lists = Partial<Record<NetworkKind, string[]>>;

const g = globalThis as typeof globalThis & {
  __strix_network_kinds?: Promise<KindTable>;
  __strix_network_kinds_run?: Promise<string | null>;
};

const storedRow = () =>
  getSingleton<KindsRow>(COLLECTIONS.GEOIP_TABLE, ROW, { states: {}, lastError: null, payload: '' });

function unpack(payload: string): Lists {
  return payload ? (JSON.parse(unpackTable(Buffer.from(payload, 'base64')).toString('utf8')) as Lists) : {};
}

/** Die Listen zum Nachschlagen. Vor dem ersten Abruf leer. */
export function kindTable(): Promise<KindTable> {
  if (!g.__strix_network_kinds) {
    const reading = storedRow().then((row) => {
      const lists = unpack(row.payload);
      return Object.fromEntries(NETWORK_KINDS.flatMap((kind) => (lists[kind] ? [[kind, compileNetworks(lists[kind])]] : [])));
    });
    g.__strix_network_kinds = reading;
    // Eine Datenbank, die gerade nicht antwortet, heißt nicht für immer „keine Listen“.
    reading.catch(() => (g.__strix_network_kinds = undefined));
  }
  return g.__strix_network_kinds;
}

export async function kindsStatus(): Promise<{ lists: KindStates; error: string | null }> {
  const row = await readGeoipInfo<KindsRow>(ROW);
  return {
    lists: { tor: row?.states.tor ?? null, vpn: row?.states.vpn ?? null, hosting: row?.states.hosting ?? null },
    error: row?.lastError ?? null,
  };
}

async function fetchList(kind: NetworkKind): Promise<string[]> {
  const { name, urls, min } = SOURCES[kind];
  // Dieselbe Prüfung wie bei den Sperrlisten: nur Adressen und Netze, keine privaten, keine riesigen.
  const entries = parseBlocklist((await Promise.all(urls.map(downloadList))).join('\n'));
  if (entries.length < min) throw new Error(`${name} liefert nur ${entries.length} Einträge, erwartet sind mindestens ${min}.`);
  return entries;
}

async function refresh(): Promise<string | null> {
  const row = await storedRow();
  const lists = unpack(row.payload);
  const states = { ...row.states };
  const at = new Date().toISOString();
  const results = await Promise.allSettled(NETWORK_KINDS.map(fetchList));
  const failures: string[] = [];
  results.forEach((result, index) => {
    const kind = NETWORK_KINDS[index];
    if (result.status === 'fulfilled') {
      lists[kind] = result.value;
      states[kind] = { at, count: result.value.length };
    } else {
      failures.push(`${SOURCES[kind].name}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
    }
  });
  const lastError = failures.length > 0 ? failures.join(' ') : null;
  await updateDocument<KindsRow>(COLLECTIONS.GEOIP_TABLE, ROW, {
    states,
    lastError,
    payload: packTable(Buffer.from(JSON.stringify(lists))).toString('base64'),
  });
  g.__strix_network_kinds = undefined;
  return lastError;
}

/** Alle Listen neu holen. Gibt zurück, was dabei scheiterte. Läuft schon ein Abruf, gilt dessen Ergebnis. */
export function refreshNetworkKinds(): Promise<string | null> {
  g.__strix_network_kinds_run ??= refresh().finally(() => (g.__strix_network_kinds_run = undefined));
  return g.__strix_network_kinds_run;
}

/** Für den Scheduler: holen, was älter als ein Tag ist. Wirft nie. */
export async function maybeRefreshNetworkKinds(): Promise<void> {
  try {
    if (!(await readGeoipRefresh()).autoRefresh) return;
    const { lists } = await kindsStatus();
    const now = Date.now();
    const current = NETWORK_KINDS.every((kind) => {
      const at = Date.parse(lists[kind]?.at ?? '');
      return at <= now && now - at < REFRESH_AFTER_MS;
    });
    if (current) return;
    const error = await refreshNetworkKinds();
    if (error) console.error(`[geoip] Netzlisten nicht vollständig geholt: ${error}`);
  } catch (err) {
    console.error('[geoip] Netzlisten nicht geholt:', err);
  }
}
