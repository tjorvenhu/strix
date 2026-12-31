import { beforeEach, describe, expect, it, vi } from 'vitest';
import { packFields } from '@/lib/dns/access';
import { azure } from '@/lib/dns/azure';
import { behavesLikeAProvider, calls, fakeFetch } from './fake-fetch';

/** Azure DNS gegen einen Nachbau nach der API-Referenz. Gegen ein echtes Konto lief es nie. */

vi.mock('node:dns/promises', () => ({ Resolver: class { resolveNs = async () => ['ns1-02.azure-dns.com']; } }));

const access = (over: Record<string, string> = {}) =>
  packFields({ AZUREDNS_SUBSCRIPTIONID: 'sub', AZUREDNS_TENANTID: 'tenant', AZUREDNS_APPID: 'app', AZUREDNS_CLIENTSECRET: 'geheim', ...over });
const zoneId = (group: string) => `/subscriptions/sub/resourceGroups/${group}/providers/Microsoft.Network/dnsZones/example.org`;
const ZONE = { id: zoneId('rg2'), name: 'example.org' };

type Raw = { name: string; type: string; etag: string; properties: Record<string, unknown> };
let sets: Raw[] = [];
let counter = 0;
/** Läuft zwischen Lesen und Schreiben, als käme jemand dazwischen. */
let meanwhile: (() => void) | null = null;

fakeFetch(({ method, url, headers, json, text }) => {
  if (url.host === 'login.microsoftonline.com') {
    const form = new URLSearchParams(text);
    return url.pathname === '/tenant/oauth2/v2.0/token' && form.get('client_secret') === 'geheim'
      ? { body: { access_token: 'bearer', expires_in: 3599 } }
      : { status: 401, body: { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.' } };
  }
  if (headers.get('authorization') !== 'Bearer bearer') return { status: 401, body: { error: { code: 'InvalidAuthenticationToken', message: 'x' } } };
  if (url.pathname.endsWith('/dnszones')) {
    const zone = (group: string, nameserver: string) => ({ id: zoneId(group), name: 'example.org', properties: { nameServers: [nameserver], zoneType: 'Public' } });
    return url.searchParams.get('$skipToken')
      ? { body: { value: [zone('rg2', 'ns1-02.azure-dns.com.')] } }
      : { body: { value: [zone('rg1', 'ns1-01.azure-dns.com.')], nextLink: `${url.href}&$skipToken=x` } };
  }
  if (url.pathname.endsWith('/recordsets')) return { body: { value: structuredClone(sets) } };
  meanwhile?.();
  const [, type, name] = /\/example\.org\/(\w+)\/(.+)$/.exec(url.pathname)!;
  const found = sets.find((set) => set.name === name && set.type.endsWith(`/${type}`));
  const match = headers.get('if-match');
  if ((match && match !== found?.etag) || (headers.get('if-none-match') === '*' && found)) return { status: 412, body: { error: { code: 'PreconditionFailed', message: 'x' } } };
  sets = sets.filter((set) => set !== found);
  if (method === 'DELETE') return { status: 200 };
  const saved = { name, type: `Microsoft.Network/dnszones/${type}`, etag: `e${(counter += 1)}`, ...(json as { properties: Record<string, unknown> }) };
  sets.push(saved);
  return { status: found ? 200 : 201, body: saved };
});

beforeEach(() => {
  sets = [];
  meanwhile = null;
});

describe('Azure DNS', () => {
  behavesLikeAProvider(azure, access(), ZONE);

  it('nimmt aus zwei Ressourcengruppen die Zone, auf die die Domain zeigt', async () => {
    const zones = await azure.listZones(access(), 'app.example.org');
    expect(zones.map(({ id, delegated }) => [id, delegated])).toEqual([[zoneId('rg2'), true], [zoneId('rg1'), false]]);
  });

  it('meldet sich für mehrere Anfragen einmal an', async () => {
    const token = access({ marker: 'einmal' });
    await azure.listZones(token);
    await azure.listRecords(token, ZONE, ['www.example.org']);
    expect(calls.filter((call) => call.url.host === 'login.microsoftonline.com')).toHaveLength(1);
  });

  it('ersetzt keinen Satz, den inzwischen jemand geändert hat, und behält dessen Angaben', async () => {
    sets = [{ name: '@', type: 'Microsoft.Network/dnszones/TXT', etag: 'alt', properties: { TTL: 60, metadata: { wer: 'jemand' }, TXTRecords: [{ value: ['v=spf1 ', '-all'] }] } }];
    await azure.createRecord(access(), ZONE, { type: 'TXT', name: 'example.org', content: 'neu', ttl: null });
    expect(sets[0].properties).toEqual({ TTL: 60, metadata: { wer: 'jemand' }, TXTRecords: [{ value: ['v=spf1 ', '-all'] }, { value: ['neu'] }] });
    meanwhile = () => void (sets[0].etag = 'fremd');
    await expect(azure.createRecord(access(), ZONE, { type: 'TXT', name: 'example.org', content: 'zwei', ttl: null })).rejects.toThrow('gerade jemand anderes geändert');
  });

  it('sieht einen Namen als belegt, dessen Art es nicht schreibt', async () => {
    sets = [{ name: 'www', type: 'Microsoft.Network/dnszones/CAA', etag: 'a', properties: { TTL: 60, caaRecords: [{ flags: 0 }] } }];
    expect((await azure.listRecords(access(), ZONE, ['www.example.org'])).map(({ type, locked }) => [type, locked])).toEqual([['CAA', true]]);
  });

  it('nennt ein abgelaufenes Geheimnis und verrät es nicht', async () => {
    const error = (await azure.listZones(access({ AZUREDNS_CLIENTSECRET: 'abgelaufen' })).catch((err: Error) => err)) as Error;
    expect(error.message).toContain('Azure DNS hat die Zugangsdaten abgelehnt');
    expect(error.message).not.toContain('abgelaufen');
  });
});
