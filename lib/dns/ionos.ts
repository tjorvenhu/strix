/**
 * Der Zugang zu IONOS (Hosting-DNS). Gebaut nach der veröffentlichten Beschreibung der API
 * (developer.hosting.ionos.de, Fassung 1.0.2), noch an keinem echten Konto erprobt.
 *
 * IONOS führt einzelne Einträge mit Kennung, unter ihrem vollen Namen und mit Zielen ohne Punkt
 * am Ende. Ein abgeschalteter Eintrag (`disabled`) ist im DNS nicht zu sehen und zählt hier
 * nicht: IONOS legt so beiseite, was einem anderen Eintrag im Weg stand.
 */

import { callProvider, readFields, refused } from './http';
import type { DnsProvider, ProviderZone, RecordWrite } from './provider';
import type { DnsRecord } from './records';
import { parseTxt } from './rrsets';
import { normalizeDomain } from './zones';

const LABEL = 'IONOS';
const API = 'https://api.hosting.ionos.com/dns/v1';
/** Von IONOS empfohlen. Eine Vorgabe der Zone gibt es nicht. */
const DEFAULT_TTL = 3600;

const HOST_TYPES = ['CNAME', 'MX', 'NS'];

interface RawRecord {
  id: string;
  name: string;
  type: string;
  content: string;
  ttl: number;
  prio?: number;
  disabled?: boolean;
}

async function call<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const { IONOS_PREFIX: prefix, IONOS_SECRET: secret } = readFields(token, LABEL, ['IONOS_PREFIX', 'IONOS_SECRET']);
  const answer = await callProvider(LABEL, `${API}${path}`, {
    method,
    headers: {
      'X-API-Key': `${prefix}.${secret}`,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (answer.status >= 400) {
    const [error] = Array.isArray(answer.json) ? (answer.json as { code?: string; message?: string }[]) : [];
    throw refused(LABEL, answer.status, error?.message ?? error?.code ?? null);
  }
  return answer.json as T;
}

function toRecord(raw: RawRecord): DnsRecord {
  return {
    id: raw.id,
    type: raw.type,
    name: normalizeDomain(raw.name),
    content: raw.type === 'TXT' ? parseTxt(raw.content) : HOST_TYPES.includes(raw.type) ? normalizeDomain(raw.content) : raw.content,
    ttl: raw.ttl ?? null,
    proxied: false,
    priority: raw.type === 'MX' ? (raw.prio ?? null) : null,
    comment: null,
    locked: raw.type === 'SOA',
  };
}

const values = (input: RecordWrite) => ({
  content: HOST_TYPES.includes(input.type) ? normalizeDomain(input.content) : input.content.trim(),
  ttl: input.ttl ?? DEFAULT_TTL,
  prio: input.priority ?? 0,
  disabled: false,
});

export const ionos: DnsProvider = {
  id: 'ionos',

  async listZones(token): Promise<ProviderZone[]> {
    const zones = await call<{ id: string; name: string; type?: string }[]>(token, 'GET', '/zones');
    // Eine Sekundärzone kommt von einem anderen Nameserver und lässt sich hier nicht ändern.
    return zones.filter((zone) => zone.type !== 'SLAVE').map(({ id, name }) => ({ id, name, delegated: null }));
  },

  async listRecords(token, zone, names) {
    const queries = names ? [...new Set(names)].map((name) => `?recordName=${encodeURIComponent(normalizeDomain(name))}`) : [''];
    const found = await Promise.all(
      queries.map((query) => call<{ records?: RawRecord[] }>(token, 'GET', `/zones/${encodeURIComponent(zone.id)}${query}`))
    );
    return found.flatMap((answer) => answer.records ?? []).filter((raw) => !raw.disabled).map(toRecord);
  },

  async createRecord(token, zone, input) {
    const [created] = await call<RawRecord[]>(token, 'POST', `/zones/${encodeURIComponent(zone.id)}/records`, [
      { name: normalizeDomain(input.name), type: input.type, ...values(input) },
    ]);
    return toRecord(created);
  },

  async updateRecord(token, zone, current, input) {
    return toRecord(
      await call<RawRecord>(token, 'PUT', `/zones/${encodeURIComponent(zone.id)}/records/${encodeURIComponent(current.id)}`, values(input))
    );
  },

  async deleteRecord(token, zone, current) {
    await call(token, 'DELETE', `/zones/${encodeURIComponent(zone.id)}/records/${encodeURIComponent(current.id)}`);
  },
};
