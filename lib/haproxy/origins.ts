/**
 * Wer kam: die Besucher der letzten 24 Stunden, sortiert danach, was hinter ihrer Adresse steht.
 *
 * Jede Adresse zählt genau einmal, in der ersten Gruppe, die passt (`NETWORK_KINDS`): die Zahlen
 * ergeben zusammen alle Besucher. Rein, gelesen wird in `origins-read.ts`.
 */

import { networkKinds, type KindTable } from '../geoip/network-kinds';
import { NETWORK_KINDS } from '../geoip/network-sources';
import { isValidSourceAddress } from './source-address';

/** `local`: aus dem eigenen Netz. `other`: steht auf keiner Liste. */
export const ORIGIN_GROUPS = [...NETWORK_KINDS, 'local', 'other'] as const;
export type OriginGroup = (typeof ORIGIN_GROUPS)[number];

/** Eine Adresse aus dem Log: wie viele Anfragen, und wie viele davon HAProxy abwies. */
export interface SeenAddress {
  ip: string;
  requests: number;
  refused: number;
}

export interface OriginRow {
  group: OriginGroup;
  addresses: number;
  requests: number;
  refused: number;
  /** Die mit den meisten Anfragen. */
  top: SeenAddress[];
}

/** Je Gruppe so viele Adressen. */
const TOP = 8;

export function groupOf(table: KindTable, ip: string, isLocal: (ip: string) => boolean): OriginGroup {
  if (isLocal(ip)) return 'local';
  return networkKinds(table, ip)[0] ?? 'other';
}

/** `seen` nach Anfragen sortiert, die meisten zuerst. */
export function groupOrigins(seen: readonly SeenAddress[], table: KindTable, isLocal: (ip: string) => boolean): OriginRow[] {
  const rows = new Map<OriginGroup, OriginRow>(
    ORIGIN_GROUPS.map((group) => [group, { group, addresses: 0, requests: 0, refused: 0, top: [] }])
  );
  for (const entry of seen) {
    const row = rows.get(groupOf(table, entry.ip, isLocal))!;
    row.addresses++;
    row.requests += entry.requests;
    row.refused += entry.refused;
    if (row.top.length < TOP) row.top.push(entry);
  }
  return [...rows.values()];
}

/** Die Ausgabe von `originsCommand`: erst eine Zeile zum Umfang, dann je Adresse eine. */
export function parseSeen(lines: readonly string[]): SeenAddress[] {
  return lines.flatMap((line) => {
    const [requests, refused, ip] = line.split(' ');
    return ip && isValidSourceAddress(ip) && Number(requests) > 0 ? [{ ip, requests: Number(requests), refused: Number(refused) }] : [];
  });
}
