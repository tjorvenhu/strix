import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileNetworks, networkKinds } from '@/lib/geoip/network-kinds';
import { TEST_DATABASE_URL, announceSkip, createTestSchema, dropTestSchema } from '../helpers/test-database';

describe('Art eines Netzes', () => {
  const table = {
    tor: compileNetworks(['198.51.100.7', '2001:db8:1::7']),
    vpn: compileNetworks(['203.0.113.0/24', '2001:db8:2::/48']),
    hosting: compileNetworks(['203.0.112.0/22', '198.51.0.0/16', '2001:db8::/32']),
    relay: compileNetworks(['203.0.113.128/25']),
    search: compileNetworks(['198.51.7.0/24']),
  };

  it('kennt einzelne Adressen und Netze jeder Länge', () => {
    expect(networkKinds(table, '203.0.112.5')).toEqual(['hosting']);
    expect(networkKinds(table, '2001:db8:9::1')).toEqual(['hosting']);
    expect(networkKinds(table, '203.0.116.1')).toEqual([]);
  });

  it('nennt bei Tor und VPN nicht noch das Rechenzentrum', () => {
    expect(networkKinds(table, '203.0.113.9')).toEqual(['vpn']);
    expect(networkKinds(table, '198.51.100.7')).toEqual(['tor']);
    expect(networkKinds(table, '::ffff:198.51.100.7')).toEqual(['tor']);
    expect(networkKinds(table, '2001:db8:1::7')).toEqual(['tor']);
    expect(networkKinds(table, '2001:db8:1::8')).toEqual(['hosting']);
    expect(networkKinds(table, '2001:db8:2:ffff::1')).toEqual(['vpn']);
  });

  it('hält Suchmaschinen und iCloud Privat-Relay nicht für VPN oder Rechenzentrum', () => {
    expect(networkKinds(table, '203.0.113.200')).toEqual(['relay']);
    expect(networkKinds(table, '198.51.7.7')).toEqual(['search']);
  });

  it('sagt ohne Liste und ohne Adresse nichts', () => {
    expect(networkKinds({}, '203.0.113.9')).toEqual([]);
    expect(networkKinds(table, '-')).toEqual([]);
  });
});

if (!TEST_DATABASE_URL) announceSkip('tests/geoip/network-kinds');

describe.skipIf(!TEST_DATABASE_URL)('Netzlisten holen', () => {
  const schema = `strix_test_kinds_${process.pid}`;
  let store: typeof import('@/lib/geoip/network-kinds-store');
  let geoip: typeof import('@/lib/geoip/store');
  let asked: string[];
  /** Hosts, die gerade nicht liefern. */
  let down: string[];

  beforeAll(async () => {
    await createTestSchema(schema);
    store = await import('@/lib/geoip/network-kinds-store');
    geoip = await import('@/lib/geoip/store');
  });
  afterAll(async () => {
    await (await import('@/lib/db/postgres-driver')).closeDatabase();
    await dropTestSchema(schema);
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    asked = [];
    down = [];
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', async (input: string) => {
      asked.push(input);
      if (down.some((host) => input.includes(host))) return new Response('', { status: 503 });
      const first = input.includes('/vpn/') ? 21 : input.includes('/datacenter/') ? 22 : input.includes('torproject') ? 23 : input.includes('icloud') ? 25 : 26;
      const length = input.includes('ipv6') ? 0 : 12_000;
      return new Response(Array.from({ length }, (_, i) => `${first}.${i >> 8}.${i & 255}.0/24`).join('\n'));
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('holt einmal am Tag, und eine Quelle, die ausfällt, behält ihre Liste', async () => {
    vi.setSystemTime(new Date('2031-03-01T03:17:00Z'));
    await store.maybeRefreshNetworkKinds();
    expect(asked).toHaveLength(10);
    expect(networkKinds(await store.kindTable(), '21.0.1.9')).toEqual(['vpn']);
    expect((await store.kindsStatus()).lists.tor).toEqual({ at: '2031-03-01T03:17:00.000Z', count: 12_000 });

    asked = [];
    vi.setSystemTime(new Date('2031-03-01T15:00:00Z'));
    await store.maybeRefreshNetworkKinds();
    expect(asked).toEqual([]);

    down = ['torproject'];
    vi.setSystemTime(new Date('2031-03-02T03:17:00Z'));
    await store.maybeRefreshNetworkKinds();
    const status = await store.kindsStatus();
    expect(status.error).toContain('503');
    expect(status.lists.tor?.at).toBe('2031-03-01T03:17:00.000Z');
    expect(status.lists.vpn?.at).toBe('2031-03-02T03:17:00.000Z');
    expect(networkKinds(await store.kindTable(), '23.0.1.9')).toEqual(['tor']);
  });

  it('fragt nicht, wenn das selbsttätige Holen aus ist', async () => {
    await geoip.writeGeoipRefresh({ autoRefresh: false });
    vi.setSystemTime(new Date('2031-05-01T03:17:00Z'));
    await store.maybeRefreshNetworkKinds();
    expect(asked).toEqual([]);
  });
});
