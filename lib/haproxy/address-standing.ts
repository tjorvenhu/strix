/**
 * Was die Schutzregeln über eine einzelne Adresse sagen: auf welchen eingeschalteten Sperrlisten sie steht, was
 * deshalb mit ihr geschieht, und ob sie gerade auf Zeit gesperrt ist.
 *
 * Nachgeschlagen wird in denselben Dateien, die HAProxy lädt. Eine Liste, die niemand eingeschaltet hat, liegt
 * nicht da und wird nicht genannt: über sie ist nichts bekannt.
 */

import fs from 'node:fs/promises';
import { compileNetworks, networksContain, type Networks } from '../geoip/network-kinds';
import { kindTable } from '../geoip/network-kinds-store';
import { addressInNetwork } from '../geoip/networks';
import { geoipTable, operatorTable } from '../geoip/store';
import { listShieldHits } from './bans';
import { BLOCKLIST_IDS, blocklistFile, ORIGIN_LISTS, type BlocklistId, type ListFileId, type ShieldSettings } from './shield';

export interface AddressStanding {
  lists: {
    id: BlocklistId;
    /** `block`: 403. `check`: erst die Aufgabe der Bot-Prüfung. `none`: eine Ausnahme lässt sie trotzdem durch. */
    effect: 'block' | 'check' | 'none';
  }[];
  /** Auf Zeit gesperrt, noch so viele Sekunden. `null`: nicht gesperrt, oder HAProxy antwortet nicht. */
  bannedFor: number | null;
}

/** Eine Liste hat bis zu 100 000 Einträge. Zerlegt wird sie nur, wenn sie sich geändert hat. */
const compiled = new Map<ListFileId, { stamp: string; networks: Networks }>();

async function networksOf(id: ListFileId): Promise<Networks | null> {
  const file = blocklistFile(id);
  try {
    const { mtimeMs, size } = await fs.stat(file);
    const stamp = `${mtimeMs}/${size}`;
    const known = compiled.get(id);
    if (known?.stamp === stamp) return known.networks;
    const lines = (await fs.readFile(file, 'utf8')).split('\n').filter((line) => line && !line.startsWith('#'));
    const networks = compileNetworks(lines);
    compiled.set(id, { stamp, networks });
    return networks;
  } catch {
    return null;
  }
}

async function isListed(id: ListFileId, ip: string): Promise<boolean> {
  const networks = await networksOf(id);
  return networks !== null && networksContain(networks, ip);
}

/**
 * Alles laden, was beim Öffnen einer Adresse nachgeschlagen wird. Ohne das zahlt der erste Klick nach einem Start
 * oder nach dem täglichen Abruf für das Zerlegen. Was schon geladen ist, kostet nichts. Wirft nie.
 */
export async function warmAddressLookup(): Promise<void> {
  await Promise.allSettled([geoipTable(), operatorTable(), kindTable(), ...[...BLOCKLIST_IDS, 'known' as const].map(networksOf)]);
}

export async function addressStanding(
  ip: string,
  { shield, timed, banHits }: { shield: ShieldSettings; timed: boolean; banHits: number | null }
): Promise<AddressStanding> {
  const active = [...shield.lists, ...shield.checks];
  const [found, known, hits] = await Promise.all([
    Promise.all(active.map((id) => isListed(id, ip))),
    active.length > 0 ? isListed('known', ip) : false,
    timed ? listShieldHits(ip) : null,
  ]);
  const free = shield.freeIps.some((network) => addressInNetwork(ip, network));
  const lists = active.filter((_, index) => found[index]).map((id) => {
    // Tor sperrt auch Bekannte, VPN und Rechenzentren nicht (`shieldLines`).
    const spared = free || (known && (id === 'vpn' || id === 'hosting' || (shield.checks as BlocklistId[]).includes(id)));
    const effect = spared ? 'none' : (ORIGIN_LISTS as readonly BlocklistId[]).includes(id) && (shield.checks as BlocklistId[]).includes(id) ? 'check' : 'block';
    return { id, effect } as const;
  });
  const ban = hits?.find((hit) => hit.address === ip && (hit.reason === 'behaviour' || (banHits !== null && hit.hits >= banHits)));
  return { lists, bannedFor: ban?.expiresIn ?? null };
}
