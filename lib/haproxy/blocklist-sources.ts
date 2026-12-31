/** Die öffentlichen Sperrlisten, die zur Wahl stehen. Rein, auch für den Browser. */

import { msgid } from '../i18n/translate';
import { NETWORK_SOURCES } from '../geoip/network-sources';
import type { BlocklistId } from './shield';

export interface BlocklistSource {
  id: BlocklistId;
  label: string;
  /** Ein Satz: wer darauf steht und wie sicher das ist. */
  text: string;
  homepage: string;
  urls: string[];
  /** Weniger Einträge als das liefert die Quelle nie, wenn sie gesund ist. */
  min: number;
}

export const BLOCKLIST_SOURCES: readonly BlocklistSource[] = [
  {
    id: 'spamhaus',
    label: 'Spamhaus DROP',
    text: msgid('Gekaperte Netze und solche, die Kriminellen gehören. Trifft kaum je einen Falschen.'),
    homepage: 'https://www.spamhaus.org/blocklists/do-not-route-or-peer/',
    urls: ['https://www.spamhaus.org/drop/drop_v4.json', 'https://www.spamhaus.org/drop/drop_v6.json'],
    min: 200,
  },
  {
    id: 'attackers',
    label: 'blocklist.de',
    text: msgid('Adressen, die andere Server in den letzten zwei Tagen angegriffen haben. Kann einen geteilten Anschluss treffen.'),
    homepage: 'https://www.blocklist.de/',
    urls: ['https://lists.blocklist.de/lists/all.txt'],
    min: 1000,
  },
  { id: 'tor', ...NETWORK_SOURCES.tor },
  { id: 'vpn', ...NETWORK_SOURCES.vpn },
  { id: 'hosting', ...NETWORK_SOURCES.hosting },
];
