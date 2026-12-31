/** Eine Liste von Netzen holen und prüfen: für die Auskunft (`network-kinds-store.ts`) wie für die Sperrlisten. */

import { downloadList } from '../download';
import { parseBlocklist } from '../haproxy/blocklists';
import { mergeNetworks } from './cidr';
import type { NetworkSource } from './network-sources';

export async function fetchNetworks(source: Pick<NetworkSource, 'urls' | 'min' | 'independent' | 'merge'>, name: string): Promise<string[]> {
  const settled = await Promise.allSettled(source.urls.map((url) => downloadList(url)));
  const failed = settled.find((result) => result.status === 'rejected');
  if (failed && !source.independent) throw failed.reason;
  const entries = parseBlocklist(settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])).join('\n'));
  if (entries.length < source.min) {
    if (failed) throw failed.reason;
    throw new Error(`${name} liefert nur ${entries.length} Einträge, erwartet sind mindestens ${source.min}.`);
  }
  return source.merge ? mergeNetworks(entries) : entries;
}
