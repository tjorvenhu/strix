import { beforeEach, describe, expect, it } from 'vitest';
import { packFields } from '@/lib/dns/access';
import { netcup } from '@/lib/dns/netcup';
import { behavesLikeAProvider, calls, fakeFetch } from './fake-fetch';

/** netcup gegen einen Nachbau nach der Beschreibung der CCP-Schnittstelle. Gegen ein echtes Konto lief es nie. */

const access = (over: Record<string, string> = {}) => packFields({ NC_CID: '12345', NC_Apikey: 'key', NC_Apipw: 'pw', ...over });
const ZONE = { id: 'example.org', name: 'example.org' };

let records: Record<string, unknown>[] = [];
let session: string | null = null;
let counter = 0;
/** Gesetzt: so antwortet netcup auf jede Frage nach einer Zone. */
let trouble: { statuscode: number; message: string } | null = null;

const done = (responsedata: unknown = '') => ({ body: { status: 'success', statuscode: 2000, responsedata } });
const refused = (statuscode: number, longmessage: string) => ({ body: { status: 'error', statuscode, shortmessage: 'Error', longmessage, responsedata: '' } });
const actions = () => calls.map((call) => (call.json as { action: string }).action);

fakeFetch(({ json }) => {
  const { action, param } = json as { action: string; param: Record<string, unknown> };
  if (param.customernumber !== '12345' || param.apikey !== 'key') return refused(4013, 'Validation Error.');
  if (action === 'login') {
    if (param.apipassword !== 'pw') return refused(4001, 'The login to the API failed.');
    session = `s${(counter += 1)}`;
    return done({ apisessionid: session });
  }
  if (param.apisessionid !== session) return refused(4001, 'The session id is not in a valid format.');
  if (action === 'logout') {
    session = null;
    return done();
  }
  if (action === 'infoDnsZone' && trouble) return refused(trouble.statuscode, trouble.message);
  if (param.domainname !== 'example.org') return refused(5028, 'Zone not found.');
  if (action === 'updateDnsRecords') {
    for (const { deleterecord, ...record } of (param.dnsrecordset as { dnsrecords: Record<string, unknown>[] }).dnsrecords) {
      if (deleterecord) records = records.filter((entry) => entry.id !== record.id);
      else if (record.id === '') records.push({ ...record, id: String((counter += 1)) });
      else Object.assign(records.find((entry) => entry.id === record.id)!, record);
    }
  }
  return done(action === 'infoDnsZone' ? { name: 'example.org', ttl: '86400' } : { dnsrecords: records });
});

beforeEach(() => {
  records = [];
  session = null;
  trouble = null;
});

describe('netcup', () => {
  behavesLikeAProvider(netcup, access(), ZONE);

  it('sucht die Zone zu einer Domain in einer Sitzung und meldet sich danach ab', async () => {
    expect(await netcup.listZones(access(), 'a.b.example.org')).toEqual([{ id: 'example.org', name: 'example.org', delegated: null }]);
    expect(actions()).toEqual(['login', 'infoDnsZone', 'infoDnsZone', 'infoDnsZone', 'logout']);
    expect(await netcup.listZones(access(), 'example.com')).toEqual([]);
  });

  it('hält eine Störung nicht für „keine Zone dieses Kontos“', async () => {
    trouble = { statuscode: 4013, message: 'Validation Error.' };
    await expect(netcup.listZones(access(), 'example.org')).resolves.toEqual([]);
    trouble = { statuscode: 5000, message: 'Too many requests.' };
    await expect(netcup.listZones(access(), 'example.org')).rejects.toThrow('netcup: Too many requests.');
    expect(actions().at(-1)).toBe('logout');
  });

  it('lässt fremde Einträge stehen und schickt sie gar nicht mit', async () => {
    records = [{ id: '7', hostname: 'www', type: 'A', priority: '0', destination: '192.0.2.7', state: 'yes' }];
    await netcup.createRecord(access(), ZONE, { type: 'A', name: 'strix.example.org', content: '192.0.2.8', ttl: null });
    expect(records.map((record) => record.hostname)).toEqual(['www', 'strix']);
    const update = calls.find((call) => (call.json as { action: string }).action === 'updateDnsRecords')!;
    expect((update.json as { param: { dnsrecordset: { dnsrecords: unknown[] } } }).param.dnsrecordset.dnsrecords).toHaveLength(1);
  });

  it('erkennt einen Schlüssel der neuen API, bevor es ihn verschickt', async () => {
    await expect(netcup.probe(access({ NC_Apikey: 'x'.repeat(64) }))).rejects.toThrow('Legacy API Key');
    expect(calls).toHaveLength(0);
  });

  it('meldet eine abgelehnte Anmeldung', async () => {
    await expect(netcup.probe(access({ NC_Apipw: 'falsch' }))).rejects.toThrow('netcup hat die Zugangsdaten abgelehnt');
    await expect(netcup.probe(access())).resolves.toBeUndefined();
  });
});
