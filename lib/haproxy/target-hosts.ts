/**
 * Unter welchem Namen ein Ziel erreichbar ist, für Logzeilen ohne Namen.
 *
 * Über HTTP/1.1 schreibt HAProxy nur den Pfad ins Log. Mit der `capture`-Zeile der
 * Grundkonfiguration steht der Name daneben, in älteren Zeilen und ohne sie nicht. Hat das Ziel genau
 * eine Domain, kann es nur diese gewesen sein. Bei mehreren bleibt der Name offen: geraten wird nicht.
 */

import fs from 'node:fs/promises';
import { HAPROXY_CFG, isWildcardDomain, parseHaproxyConfig, routeBackendFor } from './config';
import type { LogEntry } from './log-view';

type Hosts = ReadonlyMap<string, string>;

/** Das Log fragt alle paar Sekunden. Zerlegt wird die Datei nur, wenn sie sich geändert hat. */
let known: { stamp: string; hosts: Hosts } | null = null;

export function hostsOf(text: string): Hosts {
  return new Map(
    parseHaproxyConfig(text).flatMap(({ id, domains, routes }) =>
      domains.length === 1 && !isWildcardDomain(domains[0])
        ? [id, ...routes.map((route) => routeBackendFor(id, route.name))].map((backend) => [backend, domains[0]] as const)
        : []
    )
  );
}

export async function targetHosts(): Promise<Hosts> {
  try {
    const { mtimeMs, size } = await fs.stat(HAPROXY_CFG);
    const stamp = `${mtimeMs}/${size}`;
    if (known?.stamp !== stamp) known = { stamp, hosts: hostsOf(await fs.readFile(HAPROXY_CFG, 'utf8')) };
    return known.hosts;
  } catch {
    return new Map();
  }
}

export function withHosts<T extends LogEntry>(entries: T[], hosts: Hosts): T[] {
  return entries.map((entry) => {
    if (entry.kind !== 'request' || entry.host !== null || entry.backend === null || !entry.path?.startsWith('/')) return entry;
    const host = hosts.get(entry.backend);
    return host ? { ...entry, host } : entry;
  });
}
