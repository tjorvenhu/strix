import { beforeEach, describe, expect, it, vi } from 'vitest';
import { digitalocean } from '@/lib/dns/digitalocean';
import { behavesLikeAProvider, calls, fakeFetch } from './fake-fetch';

/** DigitalOcean gegen einen Nachbau nach der veröffentlichten Beschreibung der API. Gegen ein echtes Konto lief es nie. */

const dns = vi.hoisted(() => ({ nameservers: ['ns1.digitalocean.com'] }));
vi.mock('node:dns/promises', () => ({ Resolver: class { resolveNs = async () => dns.nameservers; } }));

const ZONE = { id: 'example.org', name: 'example.org' };
const NAMES = Array.from({ length: 250 }, (_, index) => `zone-${index}.example`).concat('example.org');

let records: { id: number; type: string; name: string; data: string; ttl: number; priority: null }[] = [];
let counter = 0;

fakeFetch(({ method, url, headers, json }) => {
  if (headers.get('authorization') !== 'Bearer t') return { status: 401, body: { id: 'unauthorized', message: 'Unable to authenticate you' } };
  const page = Number(url.searchParams.get('page') ?? 1);
  if (url.pathname === '/v2/domains') {
    const slice = NAMES.slice((page - 1) * 200, page * 200);
    return { body: { domains: slice.map((name) => ({ name })), links: page * 200 < NAMES.length ? { pages: { next: 'x' } } : {} } };
  }
  const id = /\/records\/(\d+)$/.exec(url.pathname)?.[1];
  const body = json as { type: string; name: string; data: string; ttl: number };
  // Ein Ziel ohne Punkt lehnt DigitalOcean ab und gibt es ohne zurück, die Domain selbst als `@`.
  if (body?.type === 'CNAME' && !body.data.endsWith('.')) {
    return { status: 422, body: { id: 'unprocessable_entity', message: 'Data needs to end with a dot (.)' } };
  }
  const stored = body && { ...body, data: body.data === 'example.org.' ? '@' : body.data.replace(/\.$/, '') };
  if (method === 'POST') {
    records.push({ priority: null, ...stored, id: (counter += 1) });
    return { status: 201, body: { domain_record: records.at(-1) } };
  }
  if (id) {
    const found = records.find((record) => record.id === Number(id))!;
    if (method === 'DELETE') {
      records = records.filter((record) => record !== found);
      return { status: 204 };
    }
    return { body: { domain_record: Object.assign(found, stored) } };
  }
  const name = url.searchParams.get('name');
  return { body: { domain_records: records.filter((record) => !name || `${record.name}.example.org` === name), links: {} } };
});

beforeEach(() => {
  records = [];
  dns.nameservers = ['ns1.digitalocean.com'];
});

describe('DigitalOcean', () => {
  behavesLikeAProvider(digitalocean, 't', ZONE);

  it('liest die Domains bis zur letzten Seite und sagt, ob diese dorthin zeigt', async () => {
    const zones = await digitalocean.listZones('t', 'www.example.org');
    expect(zones).toHaveLength(NAMES.length);
    expect(zones[0]).toEqual({ id: 'example.org', name: 'example.org', delegated: true });
    dns.nameservers = ['ns1.example.net'];
    expect((await digitalocean.listZones('t', 'www.example.org')).find((zone) => zone.name === 'example.org')?.delegated).toBe(false);
    // Nach den übrigen hat niemand gefragt.
    expect(zones.filter((zone) => zone.delegated !== null)).toHaveLength(1);
  });

  it('gibt den Grund einer Ablehnung weiter', async () => {
    await expect(digitalocean.listZones('falsch')).rejects.toThrow('DigitalOcean hat die Zugangsdaten abgelehnt');
    expect(calls.at(-1)!.url.href).not.toContain('falsch');
  });
});
