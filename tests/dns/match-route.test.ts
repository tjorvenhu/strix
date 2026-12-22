import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Exposure } from '@/lib/types';

/** Der Server steht hinter einem Router: an der Schnittstelle 10.0.0.5, von außen 203.0.113.7. */
const state = vi.hoisted(() => ({ exposure: 'public' as string, asked: 0, resolved: ['203.0.113.7'] }));

vi.mock('@/lib/session', () => ({ requireSession: async () => ({}) }));
vi.mock('@/lib/settings', () => ({ getSettings: async () => ({ exposure: state.exposure as Exposure }) }));
vi.mock('@/lib/i18n/server', () => ({ getT: async () => ({ t: (text: string) => text, locale: 'de' }) }));
vi.mock('@/lib/dns/store', () => ({ listZoneRows: async () => [], withZone: vi.fn(), zoneErrorText: vi.fn() }));
vi.mock('@/lib/dns/provider', () => ({ providerFor: vi.fn() }));
vi.mock('@/lib/setup/public-address', () => ({
  lookupPublicAddress: async () => {
    state.asked++;
    return '203.0.113.7';
  },
}));
vi.mock('node:os', () => {
  const networkInterfaces = () => ({ eth0: [{ address: '10.0.0.5', family: 'IPv4', internal: false }] });
  return { default: { networkInterfaces }, networkInterfaces };
});
vi.mock('node:dns/promises', () => ({
  Resolver: class {
    resolve4 = async () => state.resolved;
    resolve6 = async () => [];
    resolveNs = async () => [];
    resolveCname = async () => [];
    setServers() {}
  },
}));

import { GET } from '@/app/api/dns/match/route';

async function verdict(): Promise<string> {
  const response = await GET(new Request('http://localhost/api/dns/match?domains=app.example.org'));
  return (await response.json()).data[0].resolution.verdict;
}

describe('GET /api/dns/match hinter einem Router', () => {
  beforeEach(() => Object.assign(state, { exposure: 'public', asked: 0, resolved: ['203.0.113.7'] }));

  it('erkennt die öffentliche Adresse des Anschlusses als eigene', async () => {
    expect(await verdict()).toBe('matches');
  });

  it('meldet eine fremde Adresse weiter als fremd', async () => {
    state.resolved = ['198.51.100.9'];
    expect(await verdict()).toBe('elsewhere');
  });

  it('fragt bei einer internen Installation niemanden draußen', async () => {
    state.exposure = 'internal';
    expect(await verdict()).toBe('elsewhere');
    expect(state.asked).toBe(0);
  });
});
