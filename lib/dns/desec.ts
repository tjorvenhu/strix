/**
 * Der Zugang zu deSEC (`desec.io`). Gebaut nach der Dokumentation (desec.readthedocs.io), noch
 * an keinem echten Konto erprobt.
 *
 * deSEC führt Sätze und schreibt sie nur als Ganzes (`rrset-provider.ts`). Geschrieben wird über
 * den Sammelaufruf `PUT …/rrsets/`: er legt an, was fehlt, ersetzt, was da ist, und entfernt
 * einen Satz ohne Werte. Eine Vorbedingung kennt er nicht: ändern zwei gleichzeitig denselben
 * Satz, gewinnt der zweite.
 *
 * Schreiben ist auf 15 Aufrufe je Minute und 100 je Stunde und Domain begrenzt. Ein Zertifikat
 * mit Wildcard braucht vier.
 */

import { callProvider, refused, tooMany } from './http';
import { withDelegation } from './nameservers';
import { rrsetProvider, type RecordSet } from './rrset-provider';
import type { DnsProvider, ProviderZone, ZoneRef } from './provider';

const LABEL = 'deSEC';
const API = 'https://desec.io/api/v1';

/** Die kleinste TTL, die jede Domain annimmt: darunter lehnt deSEC meist ab. */
const DEFAULT_TTL = 3600;

const NAMESERVERS = ['ns1.desec.io', 'ns2.desec.org'];

/** Ein Riegel gegen eine Endlosschleife: 50 Seiten zu 500 Einträgen. */
const MAX_PAGES = 50;

interface RawRRSet {
  subname: string;
  type: string;
  ttl: number;
  records: string[];
}

/** Der erste Satz in einer Fehlerantwort: `{ detail }` oder je Feld eine Liste, beim Sammelaufruf je Satz. */
function firstText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || value === null) return null;
  for (const entry of Object.values(value)) {
    const found = firstText(entry);
    if (found) return found;
  }
  return null;
}

async function call(token: string, url: string, method = 'GET', body?: unknown) {
  const answer = await callProvider(LABEL, url, {
    method,
    headers: {
      Authorization: `Token ${token}`,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (answer.status >= 400) throw refused(LABEL, answer.status, firstText(answer.json));
  return answer;
}

/** Alle Seiten. Die nächste nennt deSEC in der Kopfzeile `Link`. */
async function list<T>(token: string, path: string, query: string): Promise<T[]> {
  const found: T[] = [];
  let url: string | null = `${API}${path}?${query}&cursor=`;
  for (let page = 0; url; page += 1) {
    if (page >= MAX_PAGES) throw tooMany(LABEL);
    const { json, headers }: Awaited<ReturnType<typeof call>> = await call(token, url);
    found.push(...(json as T[]));
    const next: string | undefined = /<([^>]+)>;\s*rel="next"/.exec(headers.get('link') ?? '')?.[1];
    // Mit der Anfrage geht der Token mit: nur zu deSEC selbst.
    url = next?.startsWith(`${API}/`) ? next : null;
  }
  return found;
}

async function listZones(token: string, near?: string): Promise<ProviderZone[]> {
  const domains = async (query: string) =>
    (await list<{ name: string }>(token, '/domains/', query)).map(({ name }) => ({ id: name, name, delegated: null }));
  // Gezielt gefragt nennt deSEC die Domain, in der ein Name liegt. Erst wenn es keine gibt, zählt
  // es alle auf: die nennt dann die Meldung.
  const owner = near ? await domains(`owns_qname=${encodeURIComponent(near.replace(/^\*\./, ''))}`) : [];
  return withDelegation(owner.length > 0 ? owner : await domains(''), near, async () => NAMESERVERS);
}

const subname = (name: string) => (name === '@' ? '' : name);

export const desec: DnsProvider = rrsetProvider({
  id: 'desec',
  listZones,

  async readSets(token, zone: ZoneRef, names): Promise<RecordSet[]> {
    const path = `/domains/${encodeURIComponent(zone.name)}/rrsets/`;
    const queries = names ? [...new Set(names)].map((name) => `subname=${encodeURIComponent(subname(name))}`) : [''];
    const pages = await Promise.all(queries.map((query) => list<RawRRSet>(token, path, query)));
    return pages.flat().map((set) => ({
      name: set.subname || '@',
      type: set.type,
      ttl: set.ttl,
      values: set.records,
    }));
  },

  async writeSet(token, zone, before, after) {
    const { name, type } = (after ?? before)!;
    await call(token, `${API}/domains/${encodeURIComponent(zone.name)}/rrsets/`, 'PUT', [
      { subname: subname(name), type, ttl: after?.ttl ?? before?.ttl ?? DEFAULT_TTL, records: after?.values ?? [] },
    ]);
  },
});
