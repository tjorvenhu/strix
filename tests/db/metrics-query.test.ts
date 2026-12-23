import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backendSlotsSql } from '@/lib/db/metrics-query';
import { TEST_DATABASE_URL, announceSkip, createTestSchema, dropTestSchema } from '../helpers/test-database';

/** Der Verkehr je Abschnitt: das SQL ohne Verbindung, das Ergebnis gegen ein echtes Postgres. */

describe('Verkehr je Abschnitt, das SQL', () => {
  it('setzt Werte als Parameter und filtert über den Index', () => {
    const { text, params } = backendSlotsSql('2026-12-22T10:00:00.000Z', 3600);
    expect(params).toEqual(['2026-12-22T10:00:00.000Z', '3600']);
    expect(text).not.toContain('2026-12-22');
    expect(text).toContain(`((data->>'collectedAt') collate "C") >= $1::text`);
  });
});

if (!TEST_DATABASE_URL) announceSkip('metrics-query');

describe.skipIf(!TEST_DATABASE_URL)('Verkehr je Abschnitt, gegen Postgres', () => {
  const schema = `strix_test_metrics_${process.pid}`;
  let query: typeof import('@/lib/db/metrics-query');
  let db: typeof import('@/lib/db');
  let driver: typeof import('@/lib/db/postgres-driver');

  beforeAll(async () => {
    await createTestSchema(schema);
    db = await import('@/lib/db');
    driver = await import('@/lib/db/postgres-driver');
    query = await import('@/lib/db/metrics-query');
  });
  afterAll(async () => {
    await driver.closeDatabase?.();
    await dropTestSchema(schema);
  });

  it('zählt je Stunde zusammen, wiegt nach Anfragen und lässt Unbekanntes unbekannt', async () => {
    const row = (scope: string, collectedAt: string, extra: object = {}) =>
      db.createDocument('haproxy_metrics', { serverId: 'local', scope, kind: 'backend', collectedAt, requests: null, http5xx: null, bytesInKb: null, bytesOutKb: null, responseMs: null, ...extra });
    await row('blog', '2026-12-22T09:59:59.000Z', { requests: 999 });
    await row('blog', '2026-12-22T10:00:00.000Z', { requests: 10, http5xx: 1, bytesInKb: 1, bytesOutKb: 4, responseMs: 100 });
    await row('blog', '2026-12-22T10:59:59.000Z', { requests: 30, http5xx: 0, bytesOutKb: 5, responseMs: 20 });
    await row('blog', '2026-12-22T12:30:00.000Z', { requests: 0 });
    await row('blog', '2026-12-22T10:10:00.000Z', { kind: 'frontend', requests: 500 });
    await row('tcp', '2026-12-22T10:10:00.000Z');

    const slots = (await query.readBackendSlots('2026-12-22T10:00:00.000Z', 3600)).sort((a, b) => a.scope.localeCompare(b.scope) || a.slot - b.slot);
    expect(slots).toEqual([
      { scope: 'blog', slot: 0, requests: 40, http5xx: 1, bytesKb: 10, responseTop: 1600, responseBottom: 40 },
      { scope: 'blog', slot: 2, requests: 0, http5xx: null, bytesKb: null, responseTop: null, responseBottom: null },
      { scope: 'tcp', slot: 0, requests: null, http5xx: null, bytesKb: null, responseTop: null, responseBottom: null },
    ]);
  });
});
