import { beforeEach, describe, expect, it, vi } from 'vitest';

const proxy = vi.hoisted(() => ({ states: [] as { backend: string; server: string; status: string }[], reloads: 0 }));
vi.mock('node:dns/promises', () => ({ lookup: async (host: string) => ({ address: `2001:db8::1 ${host}`, family: 6 }) }));
vi.mock('@/lib/haproxy/provision', () => ({
  probeProxy: async () => ({ configReadable: true, serverStates: proxy.states, raw: CONFIG }),
  withProxyLockLocal: async (_id: string, fn: () => Promise<unknown>) => fn(),
  reloadProxy: async () => {
    proxy.reloads++;
    return { code: 0, stdout: '', stderr: '' };
  },
}));

const { reloadWhenResolved, unresolvedHosts } = await import('@/lib/haproxy/unresolved');

const CONFIG = `backend wiki
    server server1 wiki.intern:8080 check
    server server2 10.0.0.5:8080 check
listen tcp_db
    server server1 db.intern:5432 check
backend shop
    server server1 shop.intern:80
`;
const state = (backend: string, server: string, status: string) => ({ backend, server, status });

describe('unresolvedHosts', () => {
  it('nennt nur Namen, die HAProxy ohne Adresse geladen hat', () => {
    expect(
      unresolvedHosts(
        [
          state('wiki', 'server1', 'MAINT (resolution)'),
          state('tcp_db', 'server1', 'MAINT (resolution)'),
          // Von Hand in Wartung oder ausgefallen: daran ändert ein Neuladen nichts.
          state('shop', 'server1', 'MAINT'),
          state('wiki', 'server2', 'DOWN'),
        ],
        CONFIG
      )
    ).toEqual(['wiki.intern', 'db.intern']);
  });

  it('findet nichts, wenn alles eine Adresse hat', () => {
    expect(unresolvedHosts([state('wiki', 'server1', 'UP')], CONFIG)).toEqual([]);
  });
});

describe('reloadWhenResolved', () => {
  const MINUTE = 60_000;
  const missing = [state('wiki', 'server1', 'MAINT (resolution)')];
  /** Jede Minute eine Nachfrage. Zurück kommt, in welchen neu geladen wurde. */
  async function minutes(from: number, count: number): Promise<number[]> {
    const loaded: number[] = [];
    for (let minute = from; minute < from + count; minute++) if (await reloadWhenResolved(minute * MINUTE)) loaded.push(minute);
    return loaded;
  }
  beforeEach(async () => {
    proxy.states = [state('wiki', 'server1', 'UP')];
    await reloadWhenResolved(0);
    proxy.reloads = 0;
  });

  it('wartet nach einem Neuladen, das nichts half, jedes Mal länger', async () => {
    proxy.states = missing;
    expect(await minutes(100, 80)).toEqual([100, 110, 130, 170]);
  });

  it('lädt sofort neu, wenn der Name nach einer Erholung wieder fehlt', async () => {
    proxy.states = missing;
    expect(await minutes(100, 5)).toEqual([100]);
    proxy.states = [state('wiki', 'server1', 'UP')];
    expect(await minutes(105, 1)).toEqual([]);
    proxy.states = missing;
    expect(await minutes(106, 5)).toEqual([106]);
  });
});
