/**
 * Ziele, deren Name beim Laden nicht auflösbar war.
 *
 * `init-addr last,libc,none` (Grundkonfiguration) lässt HAProxy trotzdem starten, das Ziel
 * bleibt aber abgeschaltet, bis neu geladen wird. Der übliche Fall ist ein Neustart des
 * Servers: HAProxy ist schneller oben als der DNS-Server im Netz. Der Scheduler fragt
 * deshalb jede Minute nach, und sobald ein solcher Name eine Adresse hat, lädt Strix neu.
 *
 * Bleibt ein Name danach trotzdem ohne Adresse, kann HAProxy mit ihr nichts anfangen (nur IPv6 auf
 * einem Server ohne IPv6). Dann wird die Pause länger: jedes Neuladen leert die Sperren auf Zeit.
 */

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { LOCAL_SERVER_ID, getSSHConfig, getServer } from '../helpers';
import { probeProxy, reloadProxy, withProxyLockLocal } from './provision';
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

const FIRST_PAUSE_MS = 10 * 60_000;
const MAX_PAUSE_MS = 6 * 60 * 60_000;
/** Je Name, für den schon neu geladen wurde: wann es wieder sein darf und wie lang die Pause war. */
const tried = new Map<string, { until: number; pause: number }>();

/** Lädt HAProxy neu, wenn ein fehlender Name inzwischen eine Adresse hat. `true`, wenn neu geladen wurde. */
export async function reloadWhenResolved(now = Date.now()): Promise<boolean> {
  const server = await getServer(LOCAL_SERVER_ID);
  const probe = await probeProxy(server);
  // Keine Antwort heißt nicht, dass alle Namen wieder da sind.
  if (!probe.configReadable || probe.serverStates.length === 0) return false;
  const missing = unresolvedHosts(probe.serverStates, probe.raw);
  for (const host of tried.keys()) if (!missing.includes(host)) tried.delete(host);
  const hosts = missing.filter((host) => (tried.get(host)?.until ?? 0) <= now);
  const found = await Promise.all(hosts.map((host) => lookup(host).then(() => host, () => null)));
  const back = found.filter((host) => host !== null);
  if (back.length === 0) return false;
  for (const host of back) {
    const pause = Math.min((tried.get(host)?.pause ?? FIRST_PAUSE_MS / 2) * 2, MAX_PAUSE_MS);
    tried.set(host, { until: now + pause, pause });
  }
  const result = await withProxyLockLocal(LOCAL_SERVER_ID, async () =>
    reloadProxy(await getSSHConfig(server))
  );
  console.log(`[haproxy] Wieder auflösbar: ${back.join(', ')}. ${result.code === 0 ? 'Neu geladen.' : 'Neuladen gescheitert.'}`);
  return result.code === 0;
}
