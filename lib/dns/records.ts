/**
 * Was ein DNS-Eintrag ist, wie Strix ihn vom Anbieter liest und schreibt.
 *
 * Geschrieben wird nur, was Strix selbst setzt: der CNAME eines Ziels
 * (`sync.ts`) und der Adress-Eintrag aus dem Assistenten (`connect.ts`). Die
 * übrigen Einträge einer Zone verwaltet man beim Anbieter.
 *
 * ── Was je Anbieter anders ist ──
 *
 * Steht in `PROVIDER_RULES` und sonst nirgends: ob es einen Proxy gibt und was
 * „keine eigene TTL" heißt, und wie lange ein neuer Eintrag braucht. Wer
 * schreibt, fragt dort, statt den Anbieter beim Namen zu kennen.
 */

import { ipv6Bytes } from './dns-wire';
import { DNS_PROVIDER_IDS, type DnsProviderId } from './zones';

/** Cloudflare: 1 heißt „automatisch", sonst mindestens 60 Sekunden. */
export const TTL_AUTO = 1;

export interface ProviderRules {
  /** Ob der Anbieter Verkehr über eigene Server leiten kann. Nur Cloudflare. */
  proxy: boolean;
  /**
   * Was „keine eigene TTL" heißt. Cloudflare: 1, der Anbieter entscheidet.
   * Alle anderen: `null`, der Anbieter nimmt die TTL, die der Name schon hat,
   * sonst die der Zone oder, wo es keine gibt, eine feste (`rfc2136.ts`: eine
   * Stunde).
   */
  defaultTtl: number | null;
  /**
   * Ob der Zugang seine Zonen aufzählen kann. Ein Nameserver über RFC 2136 und
   * netcup können es nicht, und ein Infoblox-Grid führt oft Tausende: sie suchen
   * stattdessen die Zone zu der Domain, die `listZones` als `near` bekommt.
   * Die Meldung „der Token sieht: …" gibt es dort deshalb nicht.
   */
  listsZones: boolean;
  /**
   * So lange darf ein neuer Eintrag brauchen, bis ihn alle Nameserver zeigen, wenn
   * fünf Minuten (`VISIBLE_LIMIT_MS`) zu knapp sind. Die Werte sind die von lego.
   */
  visibleLimitMs?: number;
}

const MINUTE_MS = 60_000;
const VISIBLE_LIMIT_MS = 5 * MINUTE_MS;

export const PROVIDER_RULES: Record<DnsProviderId, ProviderRules> = {
  cloudflare: { proxy: true, defaultTtl: TTL_AUTO, listsZones: true },
  hetzner: { proxy: false, defaultTtl: null, listsZones: true },
  ionos: { proxy: false, defaultTtl: null, listsZones: true, visibleLimitMs: 15 * MINUTE_MS },
  netcup: { proxy: false, defaultTtl: null, listsZones: false, visibleLimitMs: 15 * MINUTE_MS },
  inwx: { proxy: false, defaultTtl: null, listsZones: true, visibleLimitMs: 6 * MINUTE_MS },
  desec: { proxy: false, defaultTtl: null, listsZones: true },
  ovh: { proxy: false, defaultTtl: null, listsZones: true },
  route53: { proxy: false, defaultTtl: null, listsZones: true },
  azure: { proxy: false, defaultTtl: null, listsZones: true },
  digitalocean: { proxy: false, defaultTtl: null, listsZones: true },
  rfc2136: { proxy: false, defaultTtl: null, listsZones: false },
  infoblox: { proxy: false, defaultTtl: null, listsZones: false },
};

export const visibleLimit = (id: DnsProviderId): number => PROVIDER_RULES[id].visibleLimitMs ?? VISIBLE_LIMIT_MS;

/**
 * So lange kann ein Vorgang mit Zertifikat dauern: der langsamste Anbieter, dazu Prüfung,
 * Ausstellung und Neuladen. Wer auf einen Lauf wartet, gibt nicht früher auf.
 */
export const CERTIFICATE_RUN_MS = Math.max(...DNS_PROVIDER_IDS.map(visibleLimit)) + 5 * MINUTE_MS;

/** Ein Eintrag, wie Strix ihn führt, bei jedem Anbieter gleich. */
export interface DnsRecord {
  /**
   * Die Kennung beim Anbieter, oder aus Name, Art und Wert gebildet
   * (`rrsets.ts`), wo es keine gibt: bei RFC 2136 und jedem, der Sätze führt.
   */
  id: string;
  type: string;
  /** Der volle Name. */
  name: string;
  content: string;
  /** `null`: keine eigene TTL, es gilt die Vorgabe der Zone. */
  ttl: number | null;
  /** Nur bei Cloudflare je wahr. */
  proxied: boolean;
  priority: number | null;
  comment: string | null;
  /** Vom Anbieter gepflegt oder dort geschützt (z. B. der SOA): Strix ändert ihn nicht. */
  locked: boolean;
}

/**
 * Ob zwei Schreibweisen dieselbe Adresse meinen.
 *
 * `2001:db8::1` und `2001:0db8:0:0:0:0:0:1` sind dieselbe, und ein Anbieter
 * gibt nicht unbedingt die Form zurück, in der geschrieben wurde. Ohne diesen
 * Vergleich sähe ein Eintrag, der längst stimmt, bei jedem Lauf wie ein
 * falscher aus.
 */
export function sameAddress(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (left === right) return true;
  const bytes = ipv6Bytes(left);
  return bytes !== null && (ipv6Bytes(right)?.equals(bytes) ?? false);
}
