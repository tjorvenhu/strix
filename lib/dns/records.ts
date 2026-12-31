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
 * „keine eigene TTL" heißt. Wer schreibt, fragt dort, statt den Anbieter beim
 * Namen zu kennen.
 */

import { ipv6Bytes } from './dns-wire';
import type { DnsProviderId } from './zones';

/** Cloudflare: 1 heißt „automatisch", sonst mindestens 60 Sekunden. */
export const TTL_AUTO = 1;

export interface ProviderRules {
  /** Ob der Anbieter Verkehr über eigene Server leiten kann. Nur Cloudflare. */
  proxy: boolean;
  /**
   * Was „keine eigene TTL" heißt. Cloudflare: 1, der Anbieter entscheidet.
   * Hetzner: `null`, es gilt die Vorgabe der Zone. RFC 2136 und Infoblox:
   * `null`, der Anbieter nimmt die TTL, die der Name schon hat, sonst seine
   * Vorgabe (`rfc2136.ts`: eine Stunde, Infoblox: die der Zone).
   */
  defaultTtl: number | null;
  /**
   * Ob der Zugang seine Zonen aufzählen kann. Ein Nameserver über RFC 2136
   * kann es nicht, und ein Infoblox-Grid führt oft Tausende: beide suchen
   * stattdessen die Zone zu der Domain, die `listZones` als `near` bekommt.
   * Die Meldung „der Token sieht: …" gibt es dort deshalb nicht.
   */
  listsZones: boolean;
}

export const PROVIDER_RULES: Record<DnsProviderId, ProviderRules> = {
  cloudflare: { proxy: true, defaultTtl: TTL_AUTO, listsZones: true },
  hetzner: { proxy: false, defaultTtl: null, listsZones: true },
  rfc2136: { proxy: false, defaultTtl: null, listsZones: false },
  infoblox: { proxy: false, defaultTtl: null, listsZones: false },
};

/** Ein Eintrag, wie Strix ihn führt, bei jedem Anbieter gleich. */
export interface DnsRecord {
  /**
   * Die Kennung beim Anbieter. Bei Cloudflare und Infoblox seine eigene, bei
   * Hetzner und RFC 2136 aus Name, Art und Wert gebildet: dort gibt es keine.
   */
  id: string;
  type: string;
  /** Der volle Name. */
  name: string;
  content: string;
  /** `null`: keine eigene TTL, es gilt die Vorgabe der Zone (Hetzner, Infoblox). */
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
