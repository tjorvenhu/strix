/**
 * Was für ein Netz hinter einer Adresse steht: eine Suchmaschine, iCloud Privat-Relay, Tor, ein
 * VPN-Anbieter oder ein Rechenzentrum.
 *
 * Eine Auskunft, keine Sperre: dafür gibt es die Sperrlisten (`lib/haproxy/blocklists.ts`), die
 * dieselben Quellen nehmen. Die Listen kennen die verbreiteten Anbieter und nicht jeden.
 * Ohne Treffer heißt es deshalb nichts, und nie „kein VPN“.
 *
 * Rein, nachgeschlagen wird im Prozess: keine Adresse verlässt den Server.
 */

import { parseAddress } from './format';
import { NETWORK_KINDS, type NetworkKind } from './network-sources';

/** Je Familie und Länge des Netzes seine Anfänge. Eine Adresse braucht so je Länge einen Blick. */
export type Networks = Record<4 | 6, Map<number, Set<bigint>>>;
export type KindTable = Partial<Record<NetworkKind, Networks>>;

const BITS = { 4: 32, 6: 128 } as const;

/** Aus Adressen und Netzen (`203.0.113.7`, `2001:db8::/32`) eine Liste zum Nachschlagen. */
export function compileNetworks(entries: readonly string[]): Networks {
  const networks: Networks = { 4: new Map(), 6: new Map() };
  for (const entry of entries) {
    const [address, length] = entry.split('/');
    const parsed = parseAddress(address);
    if (!parsed) continue;
    const prefix = length === undefined ? BITS[parsed.family] : Number(length);
    let starts = networks[parsed.family].get(prefix);
    if (!starts) networks[parsed.family].set(prefix, (starts = new Set()));
    starts.add(parsed.key >> BigInt(BITS[parsed.family] - prefix));
  }
  return networks;
}

function contains(networks: Networks | undefined, family: 4 | 6, key: bigint): boolean {
  for (const [prefix, starts] of networks?.[family] ?? []) {
    if (starts.has(key >> BigInt(BITS[family] - prefix))) return true;
  }
  return false;
}

/**
 * Wozu eine Adresse gehört. VPN-Anbieter und Tor-Ausgänge stehen selbst in Rechenzentren:
 * „Rechenzentrum“ sagt dann nichts Neues und entfällt. Suchmaschinen und iCloud Privat-Relay
 * stehen auch auf den Listen der übrigen, dort aber zu Unrecht: sie gelten allein.
 */
export function networkKinds(table: KindTable, ip: string): NetworkKind[] {
  const parsed = parseAddress(ip);
  if (!parsed) return [];
  const found = NETWORK_KINDS.filter((kind) => contains(table[kind], parsed.family, parsed.key));
  if (found[0] === 'search' || found[0] === 'relay') return [found[0]];
  return found.length > 1 ? found.filter((kind) => kind !== 'hosting') : found;
}

/** Ob eine Adresse in einer dieser Listen liegt. */
export function networksContain(networks: Networks, ip: string): boolean {
  const parsed = parseAddress(ip);
  return parsed !== null && contains(networks, parsed.family, parsed.key);
}
