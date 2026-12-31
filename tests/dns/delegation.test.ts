import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DnsRecord } from '@/lib/dns/records';

/**
 * Der Weg über einen CNAME: was die Prüfung aus dem DNS macht, wohin der TXT-Eintrag geht, und
 * was sich anlegen und entfernen lässt. Das DNS, die Datenbank und der acme-dns-Server sind
 * nachgestellt, gegen echte läuft `pnpm acme:verify`.
 */

/** Das DNS: `innen` sieht der Resolver des Servers, `aussen` die öffentlichen. */
const net = vi.hoisted(() => ({
  inside: {} as Record<string, string[] | undefined>,
  outside: {} as Record<string, string[] | undefined>,
  /** `false`: Port 53 ins Internet ist zu. */
  open: true,
  down: false,
}));

vi.mock('node:dns/promises', () => ({
  Resolver: class {
    private at: string[] = [];
    setServers(servers: string[]) {
      this.at = servers;
    }
    private find(kind: string, name: string): string[] {
      const outside = this.at.includes('1.1.1.1') || this.at.includes('192.0.2.53');
      if (net.down || (outside && !net.open)) throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' });
      const found = (outside ? net.outside : net.inside)[`${kind} ${name}`];
      if (!found) throw Object.assign(new Error('nichts'), { code: 'ENOTFOUND' });
      return found;
    }
    resolveNs = async (name: string) => (name === 'org' ? (this.find('NS', 'org'), ['a.example']) : this.find('NS', name));
    resolve4 = async (name: string) => this.find('A', name);
    resolveCname = async (name: string) => this.find('CNAME', name);
    resolveTxt = async (name: string) => this.find('TXT', name).map((text) => [text]);
  },
}));

vi.mock('@/lib/db', async () => await import('./fake-db'));
vi.mock('@/lib/sync/role', () => ({ assertDataWritable: async () => undefined }));
const audit = vi.hoisted(() => ({ lines: [] as { action: string; details?: string }[] }));
vi.mock('@/lib/audit', () => ({ logAudit: async (line: { action: string }) => void audit.lines.push(line) }));
vi.mock('@/lib/crypto', () => ({ encrypt: (text: string) => `enc:${text}`, decrypt: (text: string) => text.replace(/^enc:/, '') }));

const acmeDns = vi.hoisted(() => ({ requests: [] as { url: string; headers: Record<string, string>; body: string }[], status: 200, down: false }));
vi.mock('@/lib/outbound', () => ({
  outbound: async (url: string, init: { headers: Record<string, string>; body?: string }) => {
    acmeDns.requests.push({ url, headers: init.headers, body: init.body ?? '' });
    if (acmeDns.down) throw Object.assign(new Error('connect ECONNREFUSED 192.0.2.8:443'), { code: 'ECONNREFUSED' });
    if (acmeDns.status !== 200) return { status: acmeDns.status, headers: {}, body: '' };
    return {
      status: 200,
      headers: {},
      body: JSON.stringify({ username: 'benutzer', password: 'sehr-geheim', subdomain: 'a1', fulldomain: 'A1.auth.example.net', allowfrom: [] }),
    };
  },
}));

const zones = vi.hoisted(() => ({ records: [] as DnsRecord[] }));
vi.mock('@/lib/dns/provider', () => ({
  providerFor: () => ({
    id: 'hetzner',
    createRecord: async (_token: string, _zone: unknown, input: { type: string; name: string; content: string }) => {
      const record = { id: `r${zones.records.length}`, ...input } as unknown as DnsRecord;
      zones.records.push(record);
      return record;
    },
    listRecords: async () => zones.records,
    deleteRecord: async (_token: string, _zone: unknown, record: DnsRecord) => void (zones.records = zones.records.filter((entry) => entry !== record)),
  }),
}));

import { createDocument, resetFakeDb, rowsOf } from './fake-db';
import { assertZoneUnused, createDelegation, listDelegations, removeDelegation } from '@/lib/dns/delegation-actions';
import { delegationRoute } from '@/lib/dns/delegation';
import { judgeDelegation, readDelegatedDomain, undelegated, validateAcmeDnsServer, normalizeAcmeDnsServer } from '@/lib/dns/delegation-rules';
import { dnsSolver } from '@/lib/acme/dns-challenge';
import type { Proof } from '@/lib/acme/client';
import { germanText } from '@/lib/i18n/translate';

const actor = { userId: 'u1', userEmail: 'ops@example.org' };
const NAME = '_acme-challenge.example.org';
const IN_ZONE = '_acme-challenge.example.org.example.net';
const cname = (where: Record<string, string[] | undefined>, target: string, name = NAME) => void (where[`CNAME ${name}`] = [target]);

beforeEach(async () => {
  resetFakeDb();
  net.inside = { 'NS org': ['x'] };
  net.outside = { 'NS org': ['x'] };
  net.open = true;
  net.down = false;
  audit.lines = [];
  acmeDns.requests = [];
  acmeDns.status = 200;
  acmeDns.down = false;
  zones.records = [];
  await createDocument('dns_zones', { provider: 'hetzner', name: 'example.net', zoneId: 'z1', apiToken: 'enc:token' });
});

describe('Die Regeln', () => {
  it('nehmen die Domain, wie jemand sie eintippt', () => {
    for (const typed of ['example.org', ' https://Example.org/ ', '*.example.org', '_acme-challenge.example.org.']) {
      expect(readDelegatedDomain(typed), typed).toBe('example.org');
    }
  });

  it('decken die Domain und ihre Wildcard, aber keine Ebene tiefer', () => {
    expect(undelegated(['example.org', '*.example.org'], ['example.org'])).toEqual([]);
    expect(undelegated(['app.example.org', '*.sub.example.org'], ['example.org'])).toEqual(['app.example.org', '*.sub.example.org']);
  });

  it('nehmen eine Adresse mit und ohne https:// an, mit Zugangsdaten darin nicht', () => {
    expect(normalizeAcmeDnsServer('auth.example.net/')).toBe('https://auth.example.net');
    expect(validateAcmeDnsServer('https://auth.example.net')).toBeNull();
    expect(validateAcmeDnsServer('http://192.0.2.8:8080')).toBeNull();
    for (const bad of ['', 'https://a:b@auth.example.net', 'https://auth.example.net/?x=1', 'ftp://auth.example.net']) {
      expect(validateAcmeDnsServer(bad), bad).not.toBeNull();
    }
  });

  it('sagen zu jedem Fehler, was zu tun ist', () => {
    const judge = (facts: Partial<Parameters<typeof judgeDelegation>[2]>) => {
      const { state, message } = judgeDelegation('intern.example.org', 'ziel.example.net', { chain: [], txt: false, doubled: null, localOnly: false, ...facts });
      return [state, germanText(message)];
    };
    expect(judge({ chain: ['zwischen.example.net', 'ziel.example.net'] })[0]).toBe('ok');
    expect(judge({ chain: ['anders.example.net'] })).toEqual(['wrong', '_acme-challenge.intern.example.org zeigt auf anders.example.net. Richtig ist ziel.example.net.']);
    expect(judge({ chain: ['ziel.example.net.example.org'] })[1]).toContain('einen Punkt ans Ende');
    expect(judge({ txt: true })[0]).toBe('blocked');
    expect(judge({ doubled: '_acme-challenge.intern.example.org.example.org' })[1]).toContain('Tragen Sie als Namen nur _acme-challenge.intern ein');
    expect(judge({})[0]).toBe('missing');
    expect(judge({ localOnly: true })[0]).toBe('unknown');
    expect(judge({ chain: null })[0]).toBe('unknown');
  });
});

describe('Anlegen und ansehen', () => {
  it('nennt für eine angebundene Zone den fertigen Eintrag, und dass er noch fehlt', async () => {
    const view = await createDelegation({ domain: '*.example.org', zone: 'example.net' }, actor, 'de');
    expect(view).toMatchObject({ domain: 'example.org', kind: 'zone', server: null, record: { type: 'CNAME', name: NAME, value: IN_ZONE }, state: 'missing', created: true });
    cname(net.outside, IN_ZONE);
    expect((await listDelegations('de'))[0]).toMatchObject({ state: 'ok', message: 'Der Eintrag steht und zeigt an die richtige Stelle.' });
    expect((await listDelegations('en'))[0].message).toBe('The record exists and points to the right place.');
    expect(audit.lines.map((line) => line.action)).toEqual(['dns_delegation_created']);
  });

  it('meldet sich bei acme-dns an und behält den Zugang für sich', async () => {
    const view = await createDelegation({ domain: 'example.org', server: 'auth.example.net' }, actor, 'de');
    expect(view.record.value).toBe('a1.auth.example.net');
    expect(rowsOf('dns_delegations')[0].access).toMatch(/^enc:.*sehr-geheim/);
    expect(JSON.stringify([view, await listDelegations('de'), audit.lines])).not.toContain('sehr-geheim');
    // Dasselbe noch einmal meldet nicht neu an: der Eintrag beim Anbieter gilt weiter.
    const again = await createDelegation({ domain: 'example.org', server: 'https://auth.example.net' }, actor, 'de');
    expect(again).toMatchObject({ id: view.id, created: false });
    expect(acmeDns.requests.filter((request) => request.url.endsWith('/register'))).toHaveLength(1);
  });

  it('lehnt ab, was nicht geht, und sagt warum', async () => {
    const create = (input: object) => createDelegation(input, actor, 'de');
    await expect(create({ domain: 'example.org' })).rejects.toThrow('wohin der CNAME zeigt');
    await expect(create({ domain: 'example.org', zone: 'example.net', server: 'x' })).rejects.toThrow('wohin der CNAME zeigt');
    await expect(create({ domain: 'org', zone: 'example.net' })).rejects.toThrow('der Punkt fehlt');
    await expect(create({ domain: 'example.org', zone: 'example.com' })).rejects.toThrow('nicht unter DNS angebunden');
    await expect(create({ domain: 'app.example.net', zone: 'example.net' })).rejects.toThrow('ein CNAME ist nicht nötig');
    acmeDns.status = 404;
    await expect(create({ domain: 'example.org', server: 'auth.example.net' })).rejects.toThrow('disable_registration');
    acmeDns.down = true;
    await expect(create({ domain: 'example.org', server: 'auth.example.net' })).rejects.toThrow('ist nicht erreichbar');
    expect(rowsOf('dns_delegations')).toHaveLength(0);
    await create({ domain: 'example.org', zone: 'example.net' });
    await expect(create({ domain: 'example.org', server: 'auth.example.net' })).rejects.toThrow('schon einen CNAME-Weg');
  });

  it('hält eine Zone fest, solange ein CNAME in sie zeigt', async () => {
    const { id } = await createDelegation({ domain: 'example.org', zone: 'example.net' }, actor, 'de');
    await expect(assertZoneUnused({ name: 'example.net' })).rejects.toThrow('Zertifikate für example.org');
    await expect(assertZoneUnused({ name: 'example.com' })).resolves.toBeUndefined();
    await removeDelegation(id, actor);
    await expect(assertZoneUnused({ name: 'example.net' })).resolves.toBeUndefined();
    await expect(removeDelegation(id, actor)).rejects.toThrow('gibt es nicht (mehr)');
  });
});

describe('Wer gefragt wird', () => {
  beforeEach(() => createDelegation({ domain: 'example.org', zone: 'example.net' }, actor, 'de'));
  const state = async () => (await listDelegations('de'))[0].state;

  it('innen reicht, wenn der Eintrag dort steht', async () => {
    cname(net.inside, IN_ZONE);
    net.open = false;
    expect(await state()).toBe('ok');
  });

  it('außen zählt, wenn das eigene Netz eine andere Fassung der Domain führt', async () => {
    net.inside['NS example.org'] = ['ns.intern'];
    net.inside['A ns.intern'] = ['10.0.0.53'];
    cname(net.outside, IN_ZONE);
    expect(await state()).toBe('ok');
  });

  it('folgt einer Kette bis ans Ziel', async () => {
    cname(net.outside, 'zwischen.example.com');
    cname(net.outside, IN_ZONE, 'zwischen.example.com');
    expect(await state()).toBe('ok');
  });

  it('ist unbekannt, wo niemand zu fragen war, und nicht „fehlt“', async () => {
    net.open = false;
    expect(await state()).toBe('unknown');
    net.down = true;
    expect(await state()).toBe('unknown');
  });

  it('findet den Eintrag unter dem doppelten Namen', async () => {
    cname(net.outside, IN_ZONE, `${NAME}.example.org`);
    expect((await listDelegations('de'))[0].message).toContain('der Anbieter hängt die Domain selbst an');
  });

  it('nennt das gestörte Ziel, wenn die Zone nicht mehr angebunden ist', async () => {
    cname(net.outside, IN_ZONE);
    resetFakeDb();
    await createDocument('dns_delegations', { domain: 'example.org', kind: 'zone', target: IN_ZONE, server: null, access: null });
    expect(await state()).toBe('target');
  });
});

describe('Beim Ausstellen', () => {
  const proofs = ['wert-1', 'wert-2'].map((dnsValue) => ({ domain: 'example.org', dnsValue }) as Proof);
  const solver = () => dnsSolver({ access: null, wait: 0, log: () => undefined, delegation: (domain) => delegationRoute(domain, () => undefined) });

  it('setzt beide Werte am Ziel in der angebundenen Zone und räumt sie weg', async () => {
    await createDelegation({ domain: 'example.org', zone: 'example.net' }, actor, 'de');
    cname(net.outside, IN_ZONE);
    const route = await delegationRoute('example.org', () => undefined);
    expect(route).toMatchObject({ name: IN_ZONE, zone: 'example.net', ownServer: false });
    const undo = [await route!.place('wert-1'), await route!.place('wert-2')];
    expect(zones.records.map(({ type, name, content }) => [type, name, content])).toEqual([['TXT', IN_ZONE, 'wert-1'], ['TXT', IN_ZONE, 'wert-2']]);
    for (const remove of undo) await remove();
    expect(zones.records).toEqual([]);
  });

  it('trägt sie bei acme-dns mit dem eigenen Zugang ein', async () => {
    await createDelegation({ domain: 'example.org', server: 'auth.example.net' }, actor, 'de');
    cname(net.outside, 'a1.auth.example.net');
    const solving = solver();
    await solving.present(proofs);
    await solving.cleanup(proofs);
    const updates = acmeDns.requests.filter((request) => request.url === 'https://auth.example.net/update');
    expect(updates.map((request) => JSON.parse(request.body))).toEqual([{ subdomain: 'a1', txt: 'wert-1' }, { subdomain: 'a1', txt: 'wert-2' }]);
    expect(updates[0].headers).toMatchObject({ 'X-Api-User': 'benutzer', 'X-Api-Key': 'sehr-geheim' });
  });

  it('scheitert ohne den CNAME mit demselben Satz wie der Knopf, und ohne etwas einzutragen', async () => {
    const view = await createDelegation({ domain: 'example.org', server: 'auth.example.net' }, actor, 'de');
    await expect(solver().present(proofs)).rejects.toThrow(view.message);
    expect(acmeDns.requests.filter((request) => request.url.endsWith('/update'))).toHaveLength(0);
  });

  it('sieht für die Domain und ihre Wildcard nur einmal nach', async () => {
    await createDelegation({ domain: 'example.org', server: 'auth.example.net' }, actor, 'de');
    cname(net.outside, 'a1.auth.example.net');
    const delegation = vi.fn((domain: string) => delegationRoute(domain, () => undefined));
    await dnsSolver({ access: null, wait: 0, log: () => undefined, delegation }).present(proofs);
    expect(delegation).toHaveBeenCalledTimes(1);
    expect(acmeDns.requests.filter((request) => request.url.endsWith('/update'))).toHaveLength(2);
  });

  it('nennt die Domain, für die es keinen Weg gibt', async () => {
    await expect(solver().present([{ ...proofs[0], domain: 'app.example.com' }])).rejects.toThrow('app.example.com: ');
  });
});
