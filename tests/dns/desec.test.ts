import { beforeEach, describe, expect, it, vi } from 'vitest';
import { desec } from '@/lib/dns/desec';
import { DnsUnreachableError } from '@/lib/dns/errors';
import { behavesLikeAProvider, calls, fakeFetch, written, type Answer } from './fake-fetch';

/** deSEC gegen einen Nachbau nach seiner Dokumentation. Gegen ein echtes Konto lief es nie. */

vi.mock('node:dns/promises', () => ({ Resolver: class { resolveNs = async () => ['ns1.desec.io', 'ns2.desec.org']; } }));

const ZONE = { id: 'example.org', name: 'example.org' };
const API = 'https://desec.io/api/v1';

interface Set {
  subname: string;
  type: string;
  ttl: number;
  records: string[];
}

let sets: Set[] = [];
/** Antworten, die vor dem Nachbau kommen. */
let first: Answer[] = [];

fakeFetch(({ method, url, headers, json }) => {
  if (first.length > 0) return first.shift();
  if (headers.get('authorization') !== 'Token t') return { status: 401, body: { detail: 'Invalid token.' } };
  const path = url.pathname.replace('/api/v1', '');
  if (path === '/domains/') {
    const owner = url.searchParams.get('owns_qname');
    if (owner !== null) return { body: owner.endsWith('example.org') ? [{ name: 'example.org' }] : [] };
    // Zwei Seiten, die zweite nennt die Kopfzeile.
    return url.searchParams.get('cursor')
      ? { body: [{ name: 'example.net' }] }
      : { body: [{ name: 'example.org' }], headers: { Link: `<${API}/domains/?cursor=>; rel="first", <${API}/domains/?cursor=zwei>; rel="next"` } };
  }
  if (method === 'PUT') {
    for (const next of json as Set[]) {
      if (next.records.length > 0 && next.ttl < 3600) return { status: 400, body: [{ ttl: ['Ensure this value is greater than or equal to 3600.'] }] };
      sets = sets.filter((set) => set.subname !== next.subname || set.type !== next.type);
      if (next.records.length > 0) sets.push(next);
    }
    return { body: json };
  }
  const subname = url.searchParams.get('subname');
  return { body: sets.filter((set) => subname === null || set.subname === subname) };
});

beforeEach(() => {
  sets = [];
  first = [];
});

describe('deSEC', () => {
  behavesLikeAProvider(desec, 't', ZONE);

  it('schreibt den ganzen Satz und lässt die übrigen Werte stehen', async () => {
    sets = [{ subname: '', type: 'A', ttl: 7200, records: ['192.0.2.1', '192.0.2.2'] }];
    await desec.createRecord('t', ZONE, { type: 'A', name: 'example.org', content: '192.0.2.3', ttl: null });
    expect(calls.at(-1)!.json).toEqual([{ subname: '', type: 'A', ttl: 7200, records: ['192.0.2.1', '192.0.2.2', '192.0.2.3'] }]);
    expect(written()).toHaveLength(1);
  });

  it('zählt auf, wenn der Token keine Zone zu der Domain hat', async () => {
    expect((await desec.listZones('t', 'app.example.com')).map((zone) => zone.name)).toEqual(['example.org', 'example.net']);
  });

  it('wartet eine kurze Ratengrenze ab und meldet eine lange', async () => {
    first = [{ status: 429, headers: { 'Retry-After': '0' }, body: {} }];
    await expect(desec.listRecords('t', ZONE, ['www.example.org'])).resolves.toEqual([]);
    first = [{ status: 429, headers: { 'Retry-After': '600' }, body: {} }];
    const error = await desec.listRecords('t', ZONE, ['www.example.org']).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(DnsUnreachableError);
    expect((error as Error).message).toContain('nimmt gerade keine weiteren Anfragen an');
  });

  it('gibt den Satz weiter, mit dem deSEC ablehnt', async () => {
    first = [{ body: [] }, { status: 400, body: [{ non_field_errors: ['RRset with conflicting type present.'] }] }];
    await expect(desec.createRecord('t', ZONE, { type: 'CNAME', name: 'www.example.org', content: 'example.org', ttl: null })).rejects.toThrow(
      'deSEC: RRset with conflicting type present.'
    );
  });
});
