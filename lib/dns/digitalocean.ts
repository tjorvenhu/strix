/**
 * Der Zugang zu DigitalOcean. Gebaut nach der veröffentlichten Beschreibung der API (Fassung 2),
 * noch an keinem echten Konto erprobt.
 *
 * DigitalOcean führt einzelne Einträge mit Kennung. Ihr Name ist relativ zur Domain (`@` ist die
 * Domain selbst), gesucht wird aber nach dem vollen. Ein Ziel muss beim Schreiben auf einen Punkt
 * enden und kommt ohne zurück, die Domain selbst als `@`.
 */

import { callProvider, refused, tooMany } from './http';
import { withDelegation } from './nameservers';
import type { DnsProvider, ProviderZone, RecordWrite, ZoneRef } from './provider';
import type { DnsRecord } from './records';
import { parseTxt, rrsetFqdn, rrsetName } from './rrsets';
import { normalizeDomain } from './zones';

const LABEL = 'DigitalOcean';
const API = 'https://api.digitalocean.com/v2';
const MAX_PAGES = 100;
/** Die Vorgabe jeder Domain dort. */
const DEFAULT_TTL = 1800;

const HOST_TYPES = ['CNAME', 'MX', 'NS'];
const NAMESERVERS = ['ns1.digitalocean.com', 'ns2.digitalocean.com', 'ns3.digitalocean.com'];

interface RawRecord {
  id: number;
  type: string;
  name: string;
  data: string;
  priority: number | null;
  ttl: number;
}

async function call<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const answer = await callProvider(LABEL, `${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (answer.status >= 400) throw refused(LABEL, answer.status, (answer.json as { message?: string } | null)?.message ?? null);
  return answer.json as T;
}

async function list<T>(token: string, path: string, field: string, query = ''): Promise<T[]> {
  const found: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const body = await call<Record<string, T[]> & { links?: { pages?: { next?: string } } }>(
      token,
      'GET',
      `${path}?per_page=200&page=${page}${query}`
    );
    found.push(...body[field]);
    if (!body.links?.pages?.next) return found;
  }
  throw tooMany(LABEL);
}

function toRecord(raw: RawRecord, zone: ZoneRef): DnsRecord {
  const host = raw.data === '@' ? zone.name : normalizeDomain(raw.data);
  return {
    id: String(raw.id),
    type: raw.type,
    name: rrsetFqdn(raw.name, zone.name),
    content: raw.type === 'TXT' ? parseTxt(raw.data) : HOST_TYPES.includes(raw.type) ? host : raw.data,
    ttl: raw.ttl ?? null,
    proxied: false,
    priority: raw.priority ?? null,
    comment: null,
    locked: raw.type === 'SOA' || (raw.type === 'NS' && raw.name === '@'),
  };
}

const payload = (input: RecordWrite, zone: ZoneRef) => ({
  type: input.type,
  name: rrsetName(input.name, zone.name),
  data: HOST_TYPES.includes(input.type) ? `${normalizeDomain(input.content)}.` : input.content.trim(),
  ttl: input.ttl ?? DEFAULT_TTL,
  ...(input.priority === undefined ? {} : { priority: input.priority }),
});

const path = (zone: ZoneRef) => `/domains/${encodeURIComponent(zone.name)}/records`;

export const digitalocean: DnsProvider = {
  id: 'digitalocean',

  async listZones(token, near): Promise<ProviderZone[]> {
    const zones = await list<{ name: string }>(token, '/domains', 'domains');
    return withDelegation(zones.map(({ name }) => ({ id: name, name, delegated: null })), near, async () => NAMESERVERS);
  },

  async listRecords(token, zone, names) {
    const queries = names ? [...new Set(names)].map((name) => `&name=${encodeURIComponent(normalizeDomain(name))}`) : [''];
    const found = await Promise.all(queries.map((query) => list<RawRecord>(token, path(zone), 'domain_records', query)));
    return found.flat().map((raw) => toRecord(raw, zone));
  },

  async createRecord(token, zone, input) {
    const { domain_record: created } = await call<{ domain_record: RawRecord }>(token, 'POST', path(zone), payload(input, zone));
    return toRecord(created, zone);
  },

  async updateRecord(token, zone, current, input) {
    const { domain_record: updated } = await call<{ domain_record: RawRecord }>(
      token,
      'PATCH',
      `${path(zone)}/${encodeURIComponent(current.id)}`,
      payload(input, zone)
    );
    return toRecord(updated, zone);
  },

  async deleteRecord(token, zone, current) {
    await call(token, 'DELETE', `${path(zone)}/${encodeURIComponent(current.id)}`);
  },
};
