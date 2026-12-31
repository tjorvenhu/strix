/** Welche Nameserver für eine Domain zuständig sind, und unter welchen Adressen sie zu fragen sind. */

import type { Resolver } from 'node:dns/promises';

/** Die Zonen, in denen die Domain liegen kann, die engste zuerst: `a.b.example.org`, `b.example.org`, `example.org`. Rein. */
export function zoneCandidates(domain: string): string[] {
  const labels = domain.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  const zones: string[] = [];
  for (let from = 0; from < labels.length - 1; from++) zones.push(labels.slice(from).join('.'));
  return zones;
}

/** Wie viele Nameserver einer Zone gefragt werden. Einer, der antwortet, genügt. */
const MAX_NAMESERVERS = 3;

/**
 * Die Adressen der Nameserver, die für die Domain zuständig sind: von der
 * Domain aufwärts die erste Zone, die Nameserver nennt.
 */
export async function nameserverAddresses(resolver: Resolver, domain: string): Promise<string[]> {
  for (const zone of zoneCandidates(domain)) {
    const names = await resolver.resolveNs(zone).catch(() => [] as string[]);
    if (names.length === 0) continue;
    const found = await Promise.all(
      names.slice(0, MAX_NAMESERVERS).map((name) => resolver.resolve4(name).catch(() => [] as string[]))
    );
    const addresses = found.flat();
    if (addresses.length > 0) return addresses.slice(0, MAX_NAMESERVERS);
  }
  return [];
}
