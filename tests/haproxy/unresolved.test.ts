import { describe, expect, it } from 'vitest';
import { unresolvedHosts } from '@/lib/haproxy/unresolved';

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
