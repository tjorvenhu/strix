/** Welche Nameserver für eine Domain zuständig sind, und unter welchen Adressen sie zu fragen sind. */

import { Resolver } from 'node:dns/promises';
import type { ProviderZone } from './provider';
import { matchZone } from './zones';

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

const plain = (name: string) => name.trim().toLowerCase().replace(/\.+$/, '');

/** Die Nameserver, die das DNS für eine Zone nennt. Leer: keine. `null`: nicht zu fragen. */
async function publishedNameservers(zone: string): Promise<string[] | null> {
  try {
    return (await new Resolver({ timeout: 3_000, tries: 2 }).resolveNs(zone)).map(plain);
  } catch (err) {
    const code = (err as { code?: string }).code;
    return code === 'ENOTFOUND' || code === 'ENODATA' ? [] : null;
  }
}

/**
 * Trägt nach, ob die Domain wirklich auf die Nameserver des Anbieters zeigt, bei den Zonen, um
 * die es geht (`near`). Für jede Zone zu fragen kostete bei einem großen Konto hunderte
 * Abfragen, und nur diese eine wird gebraucht.
 *
 * Route 53 und Azure führen mehrere Zonen mit demselben Namen. Nur eine davon ist zuständig, und
 * nur ihre Einträge wirken: sie steht danach vorn, denn `matchZone` nimmt die erste.
 */
export async function withDelegation(
  zones: readonly ProviderZone[],
  near: string | undefined,
  nameserversOf: (zone: ProviderZone) => Promise<readonly string[]>
): Promise<ProviderZone[]> {
  const best = near ? matchZone(near, [...zones]) : null;
  if (!best) return [...zones];
  const published = await publishedNameservers(best.name);
  const checked = await Promise.all(
    zones.map(async (zone) => {
      if (plain(zone.name) !== plain(best.name) || published === null) return zone;
      const own = (await nameserversOf(zone)).map(plain);
      return { ...zone, delegated: published.some((name) => own.includes(name)) };
    })
  );
  return checked.sort((a, b) => Number(b.delegated === true) - Number(a.delegated === true));
}
