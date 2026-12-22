/**
 * Ziele, deren Name beim Laden nicht auflösbar war.
 *
 * `init-addr last,libc,none` (Grundkonfiguration) lässt HAProxy trotzdem starten, das Ziel
 * bleibt aber abgeschaltet, bis neu geladen wird. Der übliche Fall ist ein Neustart des
 * Servers: HAProxy ist schneller oben als der DNS-Server im Netz. Der Scheduler fragt
 * deshalb jede Minute nach, und sobald ein solcher Name eine Adresse hat, lädt Strix neu.
 */

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { LOCAL_SERVER_ID, getSSHConfig, getServer } from '../helpers';
import { sshExec } from '../ssh';
import { buildCommand } from '../shell';
import { probeProxy, withProxyLockLocal } from './provision';
import type { BackendServerState } from './config';

const UNRESOLVED = 'MAINT (resolution)';

/** Die Namen hinter den Servern, die HAProxy ohne Adresse geladen hat. Rein. */
export function unresolvedHosts(states: readonly BackendServerState[], config: string): string[] {
  const missing = new Set(states.filter((s) => s.status === UNRESOLVED).map((s) => `${s.backend}/${s.server}`));
  if (missing.size === 0) return [];
  const hosts = new Set<string>();
  let section = '';
  for (const raw of config.split('\n')) {
    const words = raw.trim().split(/\s+/);
    if (words[0] === 'backend' || words[0] === 'listen') section = words[1] ?? '';
    if (words[0] !== 'server' || !missing.has(`${section}/${words[1]}`)) continue;
    const host = (words[2] ?? '').replace(/:\d+$/, '');
    if (host && isIP(host) === 0) hosts.add(host);
  }
  return [...hosts];
}

/** Lädt HAProxy neu, wenn ein fehlender Name inzwischen eine Adresse hat. `true`, wenn neu geladen wurde. */
export async function reloadWhenResolved(): Promise<boolean> {
  const server = await getServer(LOCAL_SERVER_ID);
  const probe = await probeProxy(server);
  const hosts = probe.configReadable ? unresolvedHosts(probe.serverStates, probe.raw) : [];
  if (hosts.length === 0) return false;
  const found = await Promise.all(hosts.map((host) => lookup(host).then(() => host, () => null)));
  const back = found.filter(Boolean);
  if (back.length === 0) return false;
  const result = await withProxyLockLocal(LOCAL_SERVER_ID, async () =>
    sshExec(await getSSHConfig(server), buildCommand(['strix-reload']), 90_000)
  );
  console.log(`[haproxy] Wieder auflösbar: ${back.join(', ')}. ${result.code === 0 ? 'Neu geladen.' : 'Neuladen gescheitert.'}`);
  return result.code === 0;
}
