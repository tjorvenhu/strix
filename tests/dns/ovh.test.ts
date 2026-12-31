import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packFields } from '@/lib/dns/access';
import { checkDnsAccess } from '@/lib/dns/access-check';
import { ovh } from '@/lib/dns/ovh';
import { behavesLikeAProvider, calls, fakeFetch, written } from './fake-fetch';

/** OVHcloud gegen einen Nachbau nach der veröffentlichten Beschreibung der API. Gegen ein echtes Konto lief es nie. */

vi.mock('node:dns/promises', () => ({ Resolver: class { resolveNs = async () => ['dns1.example.net']; } }));

const TOKEN = packFields({ OVH_END_POINT: '', OVH_AK: 'ak', OVH_AS: 'as', OVH_CK: 'ck' });
const ZONE = { id: 'example.org', name: 'example.org' };
/** So weit geht die Uhr von OVH vor. */
const AHEAD = 900;
let ahead = AHEAD;
/** Antwortet `/auth/time` mit einer Zahl? */
let clockReadable = true;
/** So oft scheitert `refresh` noch. */
let refreshFails = 0;

let records: { id: number; fieldType: string; subDomain: string; target: string; ttl: number }[] = [];
let refreshed = 0;
const ALL_ZONES = ['GET', 'POST', 'DELETE'].map((method) => ({ method, path: '/domain/zone/*' }));
let rules = ALL_ZONES;
let status = 'validated';
let counter = 0;

fakeFetch(({ method, url, headers, json, text }) => {
  if (url.pathname === '/1.0/auth/time') return { body: clockReadable ? Math.floor(Date.now() / 1000) + ahead : 'maintenance' };
  const at = Number(headers.get('x-ovh-timestamp'));
  const expected = createHash('sha1').update(['as', 'ck', method, url.href, text, at].join('+')).digest('hex');
  if (headers.get('x-ovh-signature') !== `$1$${expected}` || Math.abs(at - ahead - Date.now() / 1000) > 30) {
    return { status: 400, body: { errorCode: 'INVALID_SIGNATURE', message: 'Invalid signature' } };
  }
  const path = url.pathname.replace('/1.0', '');
  if (path === '/auth/currentCredential') return { body: { status, rules } };
  // Ein Schlüssel nur für diese Zone darf die Liste nicht sehen.
  if (path === '/domain/zone') return { status: 403, body: { errorCode: 'NOT_GRANTED_CALL', message: 'This call has not been granted' } };
  if (path === '/domain/zone/example.org') return { body: { name: 'example.org', nameServers: ['dns1.example.net', 'ns1.example.net'] } };
  if (path === '/domain/zone/example.org/refresh') {
    if (refreshFails > 0) {
      refreshFails -= 1;
      return { status: 500, body: { message: 'Internal server error' } };
    }
    refreshed += 1;
    return { status: 200 };
  }
  const id = /\/record\/(\d+)$/.exec(path)?.[1];
  if (path === '/domain/zone/example.org/record') {
    if (method === 'POST') {
      const body = json as { fieldType: string; subDomain: string; target: string; ttl: number };
      records.push({ ...body, id: (counter += 1), target: body.fieldType === 'TXT' ? `"${body.target}"` : body.target });
      return { body: records.at(-1) };
    }
    const sub = url.searchParams.get('subDomain');
    return { body: records.filter((record) => sub === null || record.subDomain === sub).map((record) => record.id) };
  }
  const found = records.find((record) => record.id === Number(id));
  if (!found) return { status: 404, body: { message: 'This service does not exist' } };
  if (method === 'GET') return { body: found };
  if (method === 'DELETE') records = records.filter((record) => record !== found);
  else Object.assign(found, json);
  return { status: 200 };
});

beforeEach(() => {
  records = [];
  refreshed = 0;
  ahead = AHEAD;
  clockReadable = true;
  refreshFails = 0;
  rules = ALL_ZONES;
  status = 'validated';
});

// Zwischen zwei Versuchen wartet Strix Sekunden, hier nicht.
beforeEach(() => {
  const real = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((work: () => void) => real(work, 0)) as typeof setTimeout);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const timesAsked = () => calls.filter((call) => call.url.pathname === '/1.0/auth/time').length;
const RECORD = { type: 'TXT', name: '_acme-challenge.example.org', content: 'wert', ttl: null };

describe('OVHcloud', () => {
  behavesLikeAProvider(ovh, TOKEN, ZONE);

  it('findet die Zone auch mit einem Schlüssel, der keine Liste sehen darf', async () => {
    expect(await ovh.listZones(TOKEN, 'a.b.example.org')).toEqual([{ id: 'example.org', name: 'example.org', delegated: true }]);
  });

  it('lässt jede Änderung wirksam werden', async () => {
    await ovh.createRecord(TOKEN, ZONE, { type: 'CNAME', name: 'www.example.org', content: 'example.org', ttl: null });
    expect(calls.find((call) => call.method === 'POST')!.json).toEqual({ fieldType: 'CNAME', subDomain: 'www', target: 'example.org.', ttl: 0 });
    expect(refreshed).toBe(1);
    expect(written().at(-1)).toBe('POST /1.0/domain/zone/example.org/refresh');
  });

  it('nennt beim Anbinden das Recht, das dem Schlüssel fehlt', async () => {
    await expect(ovh.assertWritable!(TOKEN, ZONE)).resolves.toBeUndefined();
    rules = rules.filter((rule) => rule.method !== 'DELETE');
    await expect(ovh.assertWritable!(TOKEN, ZONE)).rejects.toThrow('DELETE auf /domain/zone/example.org/record/*');
  });

  it('nimmt bei der Vorabprüfung einen Schlüssel an, der nur eine Zone darf', async () => {
    const values = { OVH_END_POINT: '', OVH_AK: 'ak', OVH_AS: 'as', OVH_CK: 'ck' };
    rules = ['GET', 'POST', 'DELETE'].map((method) => ({ method, path: '/domain/zone/example.org/*' }));
    expect(await checkDnsAccess('dns_ovh', values)).toEqual({ result: 'accepted' });
    rules = [{ method: 'POST', path: '/*' }];
    expect(await checkDnsAccess('dns_ovh', values)).toEqual({ result: 'accepted' });
    rules = [{ method: 'GET', path: '/domain/zone/*' }, { method: 'POST', path: '/sms/*' }];
    expect(await checkDnsAccess('dns_ovh', values)).toMatchObject({ result: 'rejected', message: expect.stringContaining('POST auf /domain/zone/*') });
    rules = ALL_ZONES;
    status = 'expired';
    expect((await checkDnsAccess('dns_ovh', values)).result).toBe('rejected');
  });

  it('fragt nach der Uhrzeit neu, nach einer Stunde und wenn OVH die Unterschrift ablehnt', async () => {
    await ovh.listZones(TOKEN, 'example.org');
    calls.length = 0;
    await ovh.listZones(TOKEN, 'example.org');
    expect(timesAsked()).toBe(0);
    // Die Uhr dieses Servers ist gestellt worden.
    ahead = -600;
    await expect(ovh.listZones(TOKEN, 'example.org')).resolves.toHaveLength(1);
    expect(timesAsked()).toBe(1);
    vi.useFakeTimers({ now: Date.now() + 61 * 60_000, toFake: ['Date'] });
    await ovh.listZones(TOKEN, 'example.org');
    expect(timesAsked()).toBe(2);
  });

  it('merkt sich eine Antwort ohne Uhrzeit nicht', async () => {
    vi.useFakeTimers({ now: Date.now() + 3 * 60 * 60_000, toFake: ['Date'] });
    clockReadable = false;
    ahead = 0;
    await ovh.listZones(TOKEN, 'example.org');
    clockReadable = true;
    calls.length = 0;
    await ovh.listZones(TOKEN, 'example.org');
    expect(timesAsked()).toBe(1);
  });

  it('wiederholt refresh, und nimmt den Eintrag wieder weg, wenn es dabei bleibt', async () => {
    refreshFails = 2;
    await ovh.createRecord(TOKEN, ZONE, RECORD);
    expect(refreshed).toBe(1);
    expect(records).toHaveLength(1);
    records = [];
    refreshFails = 9;
    await expect(ovh.createRecord(TOKEN, ZONE, RECORD)).rejects.toThrow('Störung');
    expect(records).toEqual([]);
  });
});
