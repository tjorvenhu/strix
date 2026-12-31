import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packFields } from '@/lib/dns/access';
import { route53 } from '@/lib/dns/route53';
import { matchZone } from '@/lib/dns/zones';
import { behavesLikeAProvider, calls, fakeFetch } from './fake-fetch';

/** Route 53 gegen einen Nachbau nach der API-Referenz. Gegen ein echtes Konto lief es nie. */

const dns = vi.hoisted(() => ({ nameservers: ['ns-1.awsdns-01.org'] }));
vi.mock('node:dns/promises', () => ({ Resolver: class { resolveNs = async () => dns.nameservers; } }));

const TOKEN = packFields({ AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE', AWS_SECRET_ACCESS_KEY: 'geheim' });
const ZONE = { id: 'ZRICHTIG', name: 'example.org' };

/** Je Satz sein XML, wie Route 53 es führt. */
let sets = new Map<string, string>();
let zones: { id: string; name: string; nameserver: string; private?: boolean }[] = [];
let status = 'INSYNC';
/** So oft lehnt Route 53 noch ab, weil an der Zone schon etwas läuft. */
let busy = 0;

const xml = (body: string) => ({ body: `<?xml version="1.0"?>\n${body}` });
const refused = (code: string, message: string, http = 400) => ({ status: http, body: `<ErrorResponse><Error><Type>Sender</Type><Code>${code}</Code><Message>${message}</Message></Error></ErrorResponse>` });
const tag = (text: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1] ?? '';
const keyOf = (set: string) => `${tag(set, 'Name')} ${tag(set, 'Type')}`;

fakeFetch(({ method, url, headers, text }) => {
  if (!headers.get('authorization')?.startsWith('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/')) return refused('InvalidClientTokenId', 'The security token included in the request is invalid', 403);
  const path = url.pathname.replace('/2013-04-01', '');
  if (path === '/hostedzone') {
    const at = zones.findIndex((zone) => zone.id === url.searchParams.get('marker'));
    const [zone, next] = zones.slice(Math.max(0, at));
    return xml(
      `<ListHostedZonesResponse><HostedZones><HostedZone><Id>/hostedzone/${zone.id}</Id><Features><ChangeGuardrails><ChangeGuardrail><Name>fremd</Name></ChangeGuardrail></ChangeGuardrails></Features>` +
        `<Name>${zone.name}.</Name><Config><PrivateZone>${zone.private ?? false}</PrivateZone></Config></HostedZone></HostedZones>` +
        `<IsTruncated>${next !== undefined}</IsTruncated>${next ? `<NextMarker>${next.id}</NextMarker>` : ''}</ListHostedZonesResponse>`
    );
  }
  if (path.startsWith('/change/')) return xml(`<GetChangeResponse><ChangeInfo><Id>${path}</Id><Status>${status}</Status></ChangeInfo></GetChangeResponse>`);
  if (!path.endsWith('/rrset')) {
    const zone = zones.find((entry) => path === `/hostedzone/${entry.id}`)!;
    return xml(`<GetHostedZoneResponse><DelegationSet><NameServers><NameServer>${zone.nameserver}</NameServer></NameServers></DelegationSet></GetHostedZoneResponse>`);
  }
  if (method === 'POST') {
    if (busy > 0) {
      busy -= 1;
      return refused('PriorRequestNotComplete', 'The request was rejected because Route 53 was still processing a prior request.');
    }
    const next = new Map(sets);
    for (const change of text.match(/<Change>[\s\S]*?<\/Change>/g) ?? []) {
      const set = tag(change, 'ResourceRecordSet');
      const key = keyOf(set);
      // DELETE muss den Satz treffen, wie er dasteht, CREATE darf keinen vorfinden.
      if (tag(change, 'Action') === 'DELETE') {
        if (next.get(key) !== set) return refused('InvalidChangeBatch', 'the values provided do not match the current values');
        next.delete(key);
      } else {
        if (next.has(key)) return refused('InvalidChangeBatch', 'it already exists');
        next.set(key, set);
      }
    }
    sets = next;
    return xml('<ChangeResourceRecordSetsResponse><ChangeInfo><Id>/change/C1</Id><Status>PENDING</Status></ChangeInfo></ChangeResourceRecordSetsResponse>');
  }
  // Die Liste beginnt beim Namen und geht danach weiter: was folgt, ist ein anderer.
  const name = url.searchParams.get('name') ?? '';
  const found = [...sets.values()].sort((a, b) => Number(keyOf(b).startsWith(`${name} `)) - Number(keyOf(a).startsWith(`${name} `)));
  const stored = found.map((set) => `<ResourceRecordSet>${set.replace('<Name>*.', '<Name>\\052.')}</ResourceRecordSet>`).join('');
  return xml(`<ListResourceRecordSetsResponse><ResourceRecordSets>${stored}</ResourceRecordSets><IsTruncated>false</IsTruncated></ListResourceRecordSetsResponse>`);
});

beforeEach(() => {
  sets = new Map();
  zones = [{ id: 'ZRICHTIG', name: 'example.org', nameserver: 'ns-1.awsdns-01.org' }];
  status = 'INSYNC';
  busy = 0;
  dns.nameservers = ['ns-1.awsdns-01.org'];
});

// Zwischen zwei Nachfragen wartet Strix Sekunden, hier nicht.
beforeEach(() => {
  const real = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((work: () => void) => real(work, 0)) as typeof setTimeout);
});
afterEach(() => vi.restoreAllMocks());

describe('Amazon Route 53', () => {
  behavesLikeAProvider(route53, TOKEN, ZONE);

  it('nimmt unter mehreren Zonen desselben Namens die, auf die die Domain zeigt', async () => {
    zones = [
      { id: 'ZPRIVAT', name: 'example.org', nameserver: 'ns-1.awsdns-01.org', private: true },
      { id: 'ZALT', name: 'example.org', nameserver: 'ns-9.awsdns-09.org' },
      { id: 'ZRICHTIG', name: 'example.org', nameserver: 'ns-1.awsdns-01.org' },
    ];
    const seen = await route53.listZones(TOKEN, 'app.example.org');
    expect(seen.map(({ id, delegated }) => [id, delegated])).toEqual([['ZRICHTIG', true], ['ZALT', false]]);
    expect(matchZone('app.example.org', seen)?.id).toBe('ZRICHTIG');
  });

  it('tauscht einen Satz in einem Auftrag und verliert die fremden Werte nicht', async () => {
    await route53.createRecord(TOKEN, ZONE, { type: 'TXT', name: 'example.org', content: 'v=spf1 <a> & "b"', ttl: 60 });
    await route53.createRecord(TOKEN, ZONE, { type: 'TXT', name: 'example.org', content: 'zwei', ttl: null });
    const post = calls.filter((call) => call.method === 'POST').at(-1)!;
    expect(post.text.match(/<Action>\w+/g)).toEqual(['<Action>DELETE', '<Action>CREATE']);
    const records = await route53.listRecords(TOKEN, ZONE, ['example.org']);
    expect(records.map(({ content, ttl }) => [content, ttl])).toEqual([['v=spf1 <a> & "b"', 60], ['zwei', 60]]);
  });

  it('wartet auf die Nameserver nur, wenn ein Wert dazukommt', async () => {
    const changes = () => calls.filter((call) => call.url.pathname.includes('/change/')).length;
    const write = (content: string) => route53.createRecord(TOKEN, ZONE, { type: 'TXT', name: '_acme-challenge.example.org', content, ttl: null });
    const first = await write('wert-der-domain');
    const second = await write('wert-der-wildcard');
    expect(changes()).toBe(2);
    status = 'PENDING';
    await route53.deleteRecord(TOKEN, ZONE, first);
    await route53.deleteRecord(TOKEN, ZONE, second);
    expect(changes()).toBe(2);
    expect(sets.size).toBe(0);
  });

  it('liest den Stern zurück und lässt einen Alias in Ruhe', async () => {
    await route53.createRecord(TOKEN, ZONE, { type: 'CNAME', name: '*.example.org', content: 'example.org', ttl: null });
    expect((await route53.listRecords(TOKEN, ZONE, ['*.example.org'])).map((record) => record.name)).toEqual(['*.example.org']);
    sets.set('www.example.org. A', '<Name>www.example.org.</Name><Type>A</Type><AliasTarget><DNSName>lb.example.net.</DNSName></AliasTarget>');
    expect((await route53.listRecords(TOKEN, ZONE, ['www.example.org']))[0]).toMatchObject({ type: 'A', locked: true });
    await expect(route53.createRecord(TOKEN, ZONE, { type: 'A', name: 'www.example.org', content: '192.0.2.1', ttl: null })).rejects.toThrow('ändert Strix nicht');
  });

  it('versucht es noch einmal, solange an der Zone etwas läuft', async () => {
    busy = 2;
    await expect(route53.createRecord(TOKEN, ZONE, { type: 'A', name: 'a.example.org', content: '192.0.2.1', ttl: null })).resolves.toMatchObject({ content: '192.0.2.1' });
    busy = 9;
    await expect(route53.createRecord(TOKEN, ZONE, { type: 'A', name: 'b.example.org', content: '192.0.2.1', ttl: null })).rejects.toThrow('keine weiteren Anfragen');
  });

  it('nennt einen falschen Schlüssel beim Namen', async () => {
    await expect(route53.listZones(packFields({ AWS_ACCESS_KEY_ID: 'FREMD', AWS_SECRET_ACCESS_KEY: 'x' }))).rejects.toThrow('Amazon Route 53 hat die Zugangsdaten abgelehnt');
  });
});
