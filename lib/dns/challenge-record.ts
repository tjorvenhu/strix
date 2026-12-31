/**
 * Wohin der TXT-Eintrag einer Prüfung geht: zum Anbieter der Domain, in eine andere angebundene
 * Zone oder zu einem acme-dns-Server (`delegation.ts`). `lib/acme/dns-challenge.ts` kennt nur
 * diese Form und wartet danach, bis er zu sehen ist.
 */

import type { DnsProvider, ZoneRef } from './provider';
import { PROVIDER_RULES, visibleLimit, type DnsRecord } from './records';
import { normalizeDomain } from './zones';

export interface ChallengeRoute {
  /** Unter welchem Namen der TXT-Eintrag steht. */
  name: string;
  /** Die Zone, deren Nameserver ihn zeigen müssen. `null`: er ist sofort zu sehen (acme-dns). */
  zone: string | null;
  /** Ein Nameserver, den man selbst betreibt: gewartet wird die eingestellte Zeit, statt nachzusehen. */
  ownServer: boolean;
  /** So lange darf es dauern, bis alle Nameserver der Zone ihn zeigen (`PROVIDER_RULES`). */
  visibleLimitMs: number;
  /** Setzt den Eintrag. Zurück kommt, wie er wieder weggeht. */
  place(value: string): Promise<() => Promise<void>>;
}

export function providerRoute(input: {
  provider: DnsProvider;
  token: string;
  zone: ZoneRef;
  name: string;
  ownServer: boolean;
}): ChallengeRoute {
  const { provider, token, zone, name, ownServer } = input;
  return {
    name,
    zone: zone.name,
    ownServer,
    visibleLimitMs: visibleLimit(provider.id),
    async place(value) {
      const record = await provider
        .createRecord(token, zone, { type: 'TXT', name, content: value, ttl: PROVIDER_RULES[provider.id].defaultTtl })
        .catch(async (err: unknown): Promise<DnsRecord> => {
          // Ein abgebrochener Versuch ließ ihn stehen, und die Zertifizierungsstelle verlangt für denselben
          // Antrag wieder denselben Wert. Er gilt, und danach wird er weggeräumt.
          const present = await provider.listRecords(token, zone, [name]).catch(() => []);
          const same = present.find(
            (entry) =>
              entry.type.toUpperCase() === 'TXT' &&
              normalizeDomain(entry.name) === normalizeDomain(name) &&
              entry.content.replace(/^"(.*)"$/, '$1') === value
          );
          if (!same) throw err;
          return same;
        });
      return () => provider.deleteRecord(token, zone, record);
    },
  };
}
