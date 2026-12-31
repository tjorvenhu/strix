import { describe, expect, it, vi } from 'vitest';

/** Das tägliche Aufräumen: ein Schritt, der scheitert, hält die übrigen nicht auf. */

const done = vi.hoisted(() => [] as string[]);

vi.mock('@/lib/db', async (original) => ({
  ...(await original<typeof import('@/lib/db')>()),
  deleteWhere: vi.fn(async (collection: string) => {
    if (collection === 'haproxy_metrics') throw new Error('canceling statement due to statement timeout');
    done.push(collection);
    return 0;
  }),
}));
vi.mock('@/lib/audit-log/settings', () => ({
  AUDIT_RETENTION_DEFAULT: 365,
  getAuditSettings: vi.fn(async () => {
    throw new Error('nicht lesbar');
  }),
}));
vi.mock('@/lib/docker', () => ({ removeStaleHelpers: vi.fn(async () => done.push('helpers')) }));
vi.mock('@/lib/session', () => ({ pruneExpiredSessions: vi.fn(async () => done.push('sessions')) }));

import { cleanUp } from '@/lib/housekeeping';

describe('cleanUp', () => {
  it('räumt alles andere weg, auch wenn die Statistik nicht will', async () => {
    const lines: string[] = [];
    await cleanUp((line) => lines.push(line));
    expect(lines).toEqual(['Statistik nicht aufgeräumt: canceling statement due to statement timeout']);
    expect(done).toEqual(['haproxy_runs', 'update_runs', 'audit_logs', 'backup_runs', 'sync_runs', 'api_requests', 'sessions', 'helpers']);
  });
});
