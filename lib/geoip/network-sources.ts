/**
 * Woher die Listen kommen, die sagen, was hinter einer Adresse steht. Rein, auch für den Browser.
 *
 * Die Reihenfolge ist die des Nachschlagens: die erste, die passt, gilt. iCloud Privat-Relay und
 * Suchmaschinen stehen vorn, weil die Listen der VPN-Anbieter und Rechenzentren sie mitführen.
 */

import { msgid } from '../i18n/translate';

export const NETWORK_KINDS = ['search', 'relay', 'tor', 'vpn', 'hosting'] as const;
export type NetworkKind = (typeof NETWORK_KINDS)[number];

export interface NetworkSource {
  /** Ein Satz: wer darauf steht. */
  text: string;
  label: string;
  homepage: string;
  /** Unter welchem Namen die Quelle genannt wird, mit ihrer Lizenz. */
  credit: string;
  urls: string[];
  /** Weniger Einträge als das liefert die Quelle nie, wenn sie gesund ist. */
  min: number;
  /** Jede Datei kommt von einem anderen Betreiber: fällt eine aus, zählen die übrigen, solange `min` erreicht ist. */
  independent?: boolean;
  /** Viele kleine Netze, die nebeneinander liegen: zusammengefasst sind es ein Zwanzigstel. */
  merge?: boolean;
}

const X4B = 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output';

export const NETWORK_SOURCES: Record<NetworkKind, NetworkSource> = {
  search: {
    label: msgid('Suchmaschinen'),
    text: msgid('Google, Bing, Apple und DuckDuckGo, an ihren eigenen Adressen erkannt.'),
    homepage: 'https://developers.google.com/search/docs/crawling-indexing/verifying-googlebot',
    credit: 'Google, Microsoft, Apple, DuckDuckGo',
    urls: [
      'https://developers.google.com/static/search/apis/ipranges/googlebot.json',
      'https://www.bing.com/toolbox/bingbot.json',
      'https://search.developer.apple.com/applebot.json',
      'https://duckduckgo.com/duckduckbot.json',
    ],
    // Ohne Google (rund 300 Netze) wäre die Liste wertlos, ohne einen der anderen nicht.
    min: 200,
    independent: true,
  },
  relay: {
    label: msgid('iCloud Privat-Relay'),
    text: msgid('Menschen mit iPhone oder Mac, deren Adresse Apple verbirgt.'),
    homepage: 'https://developer.apple.com/icloud/prepare-your-network-for-icloud-private-relay/',
    credit: 'Apple',
    urls: ['https://mask-api.icloud.com/egress-ip-ranges.csv'],
    min: 1_000,
    merge: true,
  },
  tor: {
    label: msgid('Tor-Ausgänge'),
    text: msgid('Wer über das Tor-Netz kommt und anonym bleiben will.'),
    homepage: 'https://check.torproject.org/',
    credit: 'Tor-Projekt',
    urls: ['https://check.torproject.org/torbulkexitlist'],
    min: 100,
  },
  vpn: {
    label: msgid('VPN-Anbieter'),
    text: msgid('Netze bekannter VPN-Dienste. Kleine und private VPNs stehen nicht darin.'),
    homepage: 'https://github.com/X4BNet/lists_vpn',
    credit: 'X4BNet, MIT',
    urls: [`${X4B}/vpn/ipv4.txt`, `${X4B}/vpn/ipv6.txt`],
    min: 3_000,
  },
  hosting: {
    label: msgid('Rechenzentren'),
    text: msgid('Server und Cloud-Dienste: Bots, aber auch Webhooks und Überwachung.'),
    homepage: 'https://github.com/X4BNet/lists_vpn',
    credit: 'X4BNet, MIT',
    urls: [`${X4B}/datacenter/ipv4.txt`, `${X4B}/datacenter/ipv6.txt`],
    min: 10_000,
  },
};
