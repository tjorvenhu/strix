import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Predicate } from '@/lib/db/query';

/** `deleteWhere` arbeitet einen Rückstand in Portionen ab: eine einzige Anweisung liefe in die Frist der Datenbank. */

const table = vi.hoisted(() => ({ rows: 0, limits: [] as (number | null)[] }));

vi.mock('@/lib/db/postgres-driver', () => ({
  postgresDriver: {
    removeWhere: async (_collection: string, predicates: Predicate[]) => {
      const limit = predicates.find((entry) => entry.kind === 'limit')?.value ?? null;
      table.limits.push(limit);
      const removed = Math.min(table.rows, limit ?? table.rows);
      table.rows -= removed;
      return removed;
    },
  },
}));

const { deleteWhere, Query } = await import('@/lib/db');
const OLD = Query.lessThan('collectedAt', '2026-01-01');

beforeEach(() => {
  table.limits = [];
});

describe('deleteWhere', () => {
  it('löscht alles, aber nie alles auf einmal', async () => {
    table.rows = 12_001;
    expect(await deleteWhere('haproxy_metrics', [OLD])).toBe(12_001);
    expect(table.rows).toBe(0);
    expect(table.limits).toEqual([5000, 5000, 5000]);
  });

  it('hält sich an ein eigenes Limit', async () => {
    table.rows = 100;
    expect(await deleteWhere('haproxy_metrics', [OLD, Query.limit(10)])).toBe(10);
    expect(table.limits).toEqual([10]);
  });
});
