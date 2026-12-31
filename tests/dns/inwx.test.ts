import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as OTPAuth from 'otpauth';
import { packFields } from '@/lib/dns/access';
import { inwx } from '@/lib/dns/inwx';
import { behavesLikeAProvider, calls, fakeFetch } from './fake-fetch';

/** INWX gegen einen Nachbau ihrer JSON-RPC-Schnittstelle. Gegen ein echtes Konto lief es nie. */

const SECRET = 'JBSWY3DPEHPK3PXP';
const access = (over: Record<string, string> = {}) => packFields({ INWX_User: 'strix', INWX_Password: 'pw&1', INWX_Shared_Secret: '', ...over });
const ZONE = { id: 'example.org', name: 'example.org' };
const NAMES = Array.from({ length: 130 }, (_, index) => `zone-${index}.example`).concat('example.org');

let records: Record<string, unknown>[] = [];
let sessions = new Map<string, boolean>();
let tfa = '0';
let usedCodes: string[] = [];
let counter = 0;

const done = (resData?: unknown) => ({ body: { code: 1000, msg: 'Command completed successfully', ...(resData === undefined ? {} : { resData }) } });
const refused = (code: number, msg: string) => ({ body: { code, msg } });
const ran = (method: string) => calls.filter((call) => (call.json as { method: string }).method === method);

fakeFetch(({ headers, json }) => {
  const { method, params } = json as { method: string; params: Record<string, unknown> };
  if (method === 'account.login') {
    if (params.user !== 'strix' || params.pass !== 'pw&1') return refused(2200, 'Authentication error');
    const id = `s${(counter += 1)}`;
    sessions.set(id, tfa === '0');
    return { ...done({ tfa }), headers: { 'Set-Cookie': `domrobot=${id}; path=/; secure` } };
  }
  const session = /domrobot=(\w+)/.exec(headers.get('cookie') ?? '')?.[1] ?? '';
  if (method === 'account.unlock') {
    const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(SECRET) }).generate();
    // Denselben Code nimmt INWX kein zweites Mal.
    if (params.tan !== code || usedCodes.includes(code)) return refused(2200, 'Authentication error');
    usedCodes.push(code);
    sessions.set(session, true);
    return done();
  }
  if (sessions.get(session) !== true) return refused(2200, 'Authentication error');
  switch (method) {
    case 'nameserver.list': {
      const [page, limit] = [Number(params.page), Number(params.pagelimit)];
      return done({ count: NAMES.length, domains: NAMES.slice((page - 1) * limit, page * limit).map((domain) => ({ domain })) });
    }
    case 'nameserver.info': {
      const found = records.filter((record) => !params.name || record.name === params.name);
      return done({ domain: params.domain, ...(found.length > 0 ? { count: found.length, record: found } : {}) });
    }
    case 'nameserver.createRecord':
      if (Number(params.ttl) < 300) return refused(2004, 'Parameter value range error');
      records.push({ ...params, id: (counter += 1) });
      return done({ id: counter });
    case 'nameserver.updateRecord':
      Object.assign(records.find((record) => String(record.id) === params.id)!, params);
      return done();
    default:
      records = records.filter((record) => String(record.id) !== params.id);
      return done();
  }
});

beforeEach(() => {
  records = [];
  sessions = new Map();
  usedCodes = [];
  tfa = '0';
});

afterEach(() => vi.useRealTimers());

describe('INWX', () => {
  behavesLikeAProvider(inwx, access(), ZONE);

  it('liest alle Zonen und meldet sich dafür einmal an, und neu, wenn die Sitzung weg ist', async () => {
    const token = access({ marker: 'liste' });
    expect(await inwx.listZones(token)).toHaveLength(NAMES.length);
    expect(ran('account.login')).toHaveLength(1);
    sessions.clear();
    await expect(inwx.listRecords(token, ZONE, ['www.example.org'])).resolves.toEqual([]);
    expect(ran('account.login')).toHaveLength(2);
  });

  it('rechnet den Code des zweiten Faktors und nimmt denselben kein zweites Mal', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T10:00:05Z') });
    tfa = 'GOOGLE-AUTH';
    const token = access({ INWX_Shared_Secret: SECRET });
    await inwx.listRecords(token, ZONE, ['www.example.org']);
    sessions.clear();
    const again = inwx.listRecords(token, ZONE, ['www.example.org']);
    await vi.advanceTimersByTimeAsync(27_000);
    await expect(again).resolves.toEqual([]);
    expect(new Set(usedCodes).size).toBe(2);
  });

  it('meldet sich für mehrere Anfragen mit abgelaufener Sitzung einmal neu an', async () => {
    const token = access({ marker: 'parallel' });
    const ask = () => inwx.listRecords(token, ZONE, ['www.example.org']);
    await ask();
    sessions.clear();
    await expect(Promise.all([ask(), ask(), ask()])).resolves.toEqual([[], [], []]);
    expect(ran('account.login')).toHaveLength(2);
  });

  it('vergibt die Codes nacheinander, auch über zwei Zugänge zum selben Konto', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T11:00:05Z') });
    tfa = 'GOOGLE-AUTH';
    const all = Promise.all(
      ['a', 'b', 'c'].map((marker) => inwx.listRecords(access({ marker, INWX_Shared_Secret: SECRET }), ZONE, ['www.example.org']))
    );
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(all).resolves.toEqual([[], [], []]);
    expect(new Set(usedCodes).size).toBe(3);
  });

  it('wartet nicht auf eine halbe Minute, die nur vor dem Zurückstellen der Uhr lag', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T09:00:05Z') });
    tfa = 'GOOGLE-AUTH';
    await expect(inwx.listRecords(access({ marker: 'uhr', INWX_Shared_Secret: SECRET }), ZONE, ['www.example.org'])).resolves.toEqual([]);
  });

  it('sagt, was zu tun ist, wenn das Geheimnis fehlt oder das Passwort nicht stimmt', async () => {
    await expect(inwx.listZones(access({ INWX_Password: 'falsch' }))).rejects.toThrow('INWX hat die Zugangsdaten abgelehnt');
    tfa = 'GOOGLE-AUTH';
    await expect(inwx.listZones(access({ marker: 'ohne' }))).rejects.toThrow('verlangt einen zweiten Faktor');
  });
});
