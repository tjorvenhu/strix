import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DnsZone } from '@/lib/types';

/** Die Liste der Domains: ein Anbieter, der ohnehin alle Zonen nennt, wird je Zugang nur einmal gefragt. */

const state = vi.hoisted(() => ({ zones: [] as { name: string; provider: string; apiToken: string }[], asked: [] as string[], broken: false }));

vi.mock('@/lib/dns/store', () => ({
  listZoneRows: async () => state.zones,
  forClient: ({ name }: DnsZone) => ({ name }),
  withZone: (zone: DnsZone, work: (token: string) => Promise<unknown>) => work(zone.apiToken),
  zoneErrorText: (err: Error) => err.message,
}));
vi.mock('@/lib/dns/provider', () => ({
  providerFor: ({ provider }: DnsZone) => ({
    id: provider,
    ...(provider === 'cloudflare' ? { listsAll: true } : {}),
    listZones: async (token: string, near: string) => {
      state.asked.push(`${provider} ${token} ${near}`);
      if (state.broken) throw new Error('nicht erreichbar');
      return provider === 'cloudflare' ? ['a.example', 'b.example'].map((name) => ({ id: name, name, delegated: true })) : [{ id: near, name: near, delegated: null }];
    },
  }),
}));

const { checkZones } = await import('@/lib/dns/zone-check');
const zone = (name: string, provider: string, apiToken: string) => ({ name, provider, apiToken });

describe('checkZones', () => {
  beforeEach(() => {
    state.asked = [];
    state.broken = false;
  });

  it('fragt je Zugang einmal, wo die Antwort alle Zonen nennt, sonst je Zone', async () => {
    state.zones = [zone('a.example', 'cloudflare', 't1'), zone('b.example', 'cloudflare', 't1'), zone('c.example', 'cloudflare', 't2'), zone('d.example', 'netcup', 't1'), zone('e.example', 'netcup', 't1')];
    const checked = await checkZones('de');
    expect(state.asked).toEqual(['cloudflare t1 a.example', 'cloudflare t2 c.example', 'netcup t1 d.example', 'netcup t1 e.example']);
    expect(checked.map(({ name, status }) => [name, status])).toEqual([['a.example', 'ok'], ['b.example', 'ok'], ['c.example', 'error'], ['d.example', 'ok'], ['e.example', 'ok']]);
  });

  it('zeigt einen Fehler an jeder Zone und fragt beim nächsten Mal neu', async () => {
    state.zones = [zone('a.example', 'cloudflare', 't1'), zone('b.example', 'cloudflare', 't1')];
    state.broken = true;
    expect((await checkZones('de')).map((entry) => entry.lastError)).toEqual(['nicht erreichbar', 'nicht erreichbar']);
    state.broken = false;
    expect((await checkZones('de')).map((entry) => entry.status)).toEqual(['ok', 'ok']);
    expect(state.asked).toHaveLength(2);
  });
});
