import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { packFields } from '@/lib/dns/access';
import { ovh } from '@/lib/dns/ovh';
import { behavesLikeAProvider, calls, fakeFetch, written } from './fake-fetch';

/** OVHcloud gegen einen Nachbau nach der veröffentlichten Beschreibung der API. Gegen ein echtes Konto lief es nie. */

vi.mock('node:dns/promises', () => ({ Resolver: class { resolveNs = async () => ['dns1.example.net']; } }));

const TOKEN = packFields({ OVH_END_POINT: '', OVH_AK: 'ak', OVH_AS: 'as', OVH_CK: 'ck' });
const ZONE = { id: 'example.org', name: 'example.org' };
/** So weit geht die Uhr von OVH vor. */
const AHEAD = 900;

let records: { id: number; fieldType: string; subDomain: string; target: string; ttl: number }[] = [];
let refreshed = 0;
let rules = [{ method: 'GET', path: '/domain/zone/*' }, { method: 'POST', path: '/domain/zone/*' }, { method: 'DELETE', path: '/domain/zone/*' }];
let counter = 0;

fakeFetch(({ method, url, headers, json, text }) => {
  if (url.pathname === '/1.0/auth/time') return { body: Math.floor(Date.now() / 1000) + AHEAD };
  const at = Number(headers.get('x-ovh-timestamp'));
  const expected = createHash('sha1').update(['as', 'ck', method, url.href, text, at].join('+')).digest('hex');
  if (headers.get('x-ovh-signature') !== `$1$${expected}` || Math.abs(at - AHEAD - Date.now() / 1000) > 30) {
    return { status: 400, body: { errorCode: 'INVALID_SIGNATURE', message: 'Invalid signature' } };
  }
  const path = url.pathname.replace('/1.0', '');
  if (path === '/auth/currentCredential') return { body: { status: 'validated', rules } };
  // Ein Schlüssel nur für diese Zone darf die Liste nicht sehen.
  if (path === '/domain/zone') return { status: 403, body: { errorCode: 'NOT_GRANTED_CALL', message: 'This call has not been granted' } };
  if (path === '/domain/zone/example.org') return { body: { name: 'example.org', nameServers: ['dns1.example.net', 'ns1.example.net'] } };
  if (path === '/domain/zone/example.org/refresh') {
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
});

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
});
