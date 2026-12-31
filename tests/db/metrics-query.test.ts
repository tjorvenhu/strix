import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { metricSlotsSql } from '@/lib/db/metrics-query';
import { foldSlots } from '@/lib/haproxy/target-traffic';
import { toPoints } from '@/lib/haproxy/stats-series';
import { TEST_DATABASE_URL, announceSkip, createTestSchema, dropTestSchema } from '../helpers/test-database';

/** Die Zeitreihe von HAProxy: das SQL ohne Verbindung, das Ergebnis gegen ein echtes Postgres. */

const HOUR = 3_600_000;
const TEN = Date.parse('2026-12-22T10:00:00.000Z');

describe('Fenster der Zeitreihe, das SQL', () => {
  it('setzt Werte als Parameter und filtert über den Index', () => {
    const { text, params } = metricSlotsSql(TEN, TEN + HOUR, HOUR);
    expect(params).toEqual(['2026-12-22T10:00:00.000Z', '2026-12-22T11:00:00.000Z', '3600000']);
    expect(text).not.toContain('2026-12-22');
    expect(text).toContain(`((data->>'collectedAt') collate "C") >= $1::text`);
  });
});

if (!TEST_DATABASE_URL) announceSkip('metrics-query');

describe.skipIf(!TEST_DATABASE_URL)('Zeitreihe gegen Postgres', () => {
  const schema = `strix_test_metrics_${process.pid}`;
  let query: typeof import('@/lib/db/metrics-query');
  let history: typeof import('@/lib/haproxy/stats-history');
  let driver: typeof import('@/lib/db/postgres-driver');

  beforeAll(async () => {
    await createTestSchema(schema);
    driver = await import('@/lib/db/postgres-driver');
    query = await import('@/lib/db/metrics-query');
    history = await import('@/lib/haproxy/stats-history');
  });
  afterAll(async () => {
    await driver.closeDatabase?.();
    await dropTestSchema(schema);
  });
  beforeEach(async () => {
    await driver.runStatement('haproxy_metrics', { text: 'delete from haproxy_metrics', params: [] });
    (globalThis as { __strix_stats_history?: Map<number, unknown> }).__strix_stats_history?.clear();
    (globalThis as { __strix_recent_metrics?: unknown }).__strix_recent_metrics = null;
  });

  type Metric = Parameters<typeof import('@/lib/db/metrics-query').insertMetrics>[0][number];
  const row = (scope: string, at: number, extra: Partial<Metric> = {}): Metric => ({
    serverId: 'local', scope, kind: 'backend', collectedAt: new Date(at).toISOString(),
    requests: null, http2xx: null, http3xx: null, http4xx: null, http5xx: null, httpOther: null,
    denied: null, errors: null, retries: null, bytesInKb: null, bytesOutKb: null,
    responseMs: null, totalMs: null, queueMs: null, sessionsCurrent: null, sessionsMax: null,
    ...extra,
  });

  it('zählt je Abschnitt und je Sorte zusammen, in den Grenzen des Zeitraums', async () => {
    await query.insertMetrics([
      row('blog', TEN - 1, { requests: 999 }),
      row('blog', TEN, { requests: 100 }),
      row('shop', TEN, { requests: 50 }),
      row('blog', TEN + HOUR / 2, { requests: 30 }),
      row('blog', TEN + HOUR, { requests: 7 }),
      row('blog', TEN + 2 * HOUR, { requests: 999 }),
      row('blog', TEN, { kind: 'frontend', requests: 500 }),
    ]);
    const slots = await query.readMetricSlots(TEN, TEN + 2 * HOUR, HOUR);
    const requests = (kind: string, scope: string | null) =>
      toPoints(slots.filter((slot) => slot.kind === kind && slot.scope === scope)).map((point) => point.requests);
    expect(requests('backend', 'blog')).toEqual([130, 7]);
    expect(requests('backend', null)).toEqual([180, 7]);
    expect(requests('frontend', null)).toEqual([500]);
  });

  it('addiert Momentanwerte über die Abschnitte und mittelt sie über die Runden', async () => {
    await query.insertMetrics([
      row('blog', TEN, { sessionsCurrent: 4 }),
      row('shop', TEN, { sessionsCurrent: 3 }),
      row('blog', TEN + HOUR / 2, { sessionsCurrent: 1 }),
    ]);
    const slots = await query.readMetricSlots(TEN, TEN + HOUR, HOUR);
    expect(toPoints(slots.filter((slot) => slot.scope === null))[0].sessionsCurrent).toBe(4);
  });

  it('wiegt Antwortzeiten nach Anfragen, ohne bekannte Anfragen zählt die Zeile einfach', async () => {
    await query.insertMetrics([
      // Ungewichtet wären es 470 ms, eine Zahl, die für keinen der beiden Dienste stimmt.
      row('gross', TEN, { requests: 10_000, responseMs: 40 }),
      row('klein', TEN, { requests: 3, responseMs: 900 }),
      row('blog', TEN + HOUR, { responseMs: 100 }),
      row('shop', TEN + HOUR, { responseMs: 200 }),
      row('leer', TEN + 2 * HOUR, { requests: 0, responseMs: 87 }),
    ]);
    const slots = await query.readMetricSlots(TEN, TEN + 3 * HOUR, HOUR);
    expect(toPoints(slots.filter((slot) => slot.scope === null)).map((point) => point.responseMs)).toEqual([40, 150, null]);
  });

  it('liest abgeschlossene Fenster einmal und die jüngsten jedes Mal', async () => {
    const now = TEN + 24 * HOUR + 7 * 60_000;
    const requests = async (at = now) =>
      toPoints((await history.readHistory(24, at)).filter((slot) => slot.scope === 'blog')).reduce(
        (sum, point) => sum + (point.requests ?? 0),
        0
      );
    await query.insertMetrics([
      row('blog', now - 24 * HOUR - 1, { requests: 100_000 }),
      row('blog', now - 24 * HOUR + 1, { requests: 1 }),
      row('blog', now - 12 * HOUR, { requests: 10 }),
      row('blog', now - 60_000, { requests: 100 }),
    ]);
    expect(await requests()).toBe(111);

    // Was in einem gemerkten Fenster dazukommt, gibt es im Betrieb nicht. Hier zeigt es, dass nicht neu gelesen wird.
    await query.insertMetrics([
      row('blog', now - 12 * HOUR, { requests: 5_000 }),
      row('blog', now - 30_000, { requests: 1_000 }),
    ]);
    expect(await requests()).toBe(1_111);

    // Später wandern die jüngsten Minuten in den Speicher, und vorn fällt weg, was zu alt ist.
    expect(await requests(now + HOUR)).toBe(1_110);
    expect(await requests(now + HOUR)).toBe(1_110);
  });

  it('fragt bei zwei Aufrufen zugleich nicht doppelt', async () => {
    const now = TEN + 24 * HOUR;
    await query.insertMetrics([row('blog', now - 12 * HOUR, { requests: 10 })]);
    const [a, b] = await Promise.all([history.readHistory(24, now), history.readHistory(24, now)]);
    expect(a).toEqual(b);
    expect(a.filter((slot) => slot.scope === 'blog')).toHaveLength(1);
  });

  it('rechnet daraus den Verkehr je Ziel, stundenweise ab Beginn', async () => {
    await query.insertMetrics([
      row('blog', TEN, { requests: 10, http5xx: 1, bytesInKb: 1, bytesOutKb: 4, responseMs: 100 }),
      row('blog', TEN + HOUR / 2, { requests: 30, http5xx: 0, bytesOutKb: 5, responseMs: 20 }),
      row('blog', TEN + 2 * HOUR, { requests: 0 }),
      row('tcp', TEN),
    ]);
    const width = HOUR / 6;
    const { blog, tcp } = foldSlots(await query.readMetricSlots(TEN, TEN + 24 * HOUR, width), TEN, width);
    expect(blog).toMatchObject({ requests: 40, http5xx: 1, bytesKb: 10, responseTop: 1600, responseBottom: 40 });
    expect(blog.hours.slice(0, 4)).toEqual([40, null, 0, null]);
    expect(tcp).toMatchObject({ requests: null, bytesKb: null, responseBottom: 0 });
  });

  it('nennt zu einem Punkt die Zeit, die seine Runden wirklich zählen', async () => {
    const MINUTE = 60_000;
    // Der Takt läuft zwanzig Sekunden neben der vollen Minute.
    const rounds = [-1, 0, 1, 2].map((n) => TEN + n * MINUTE + 20_000);
    await query.insertMetrics(rounds.map((at) => row('blog', at)));
    expect(await query.readRoundWindow(TEN, TEN + 2 * MINUTE)).toEqual({ after: rounds[0], until: rounds[2] });
    expect(await query.readRoundWindow(TEN + HOUR, TEN + 2 * HOUR)).toBeNull();
  });

  it('liest für die Live-Werte die Zeilen selbst, bis zur nächsten Runde nur einmal', async () => {
    await query.insertMetrics([row('blog', TEN), row('blog', TEN, { kind: 'frontend' }), row('shop', TEN), row('blog', TEN - HOUR)]);
    const since = new Date(TEN).toISOString();
    expect(await query.readRecentMetrics(since)).toHaveLength(3);

    await driver.runStatement('haproxy_metrics', { text: 'delete from haproxy_metrics', params: [] });
    expect(await query.readRecentMetrics(since)).toHaveLength(3);
    // Das Fenster wandert auch im Gemerkten weiter, und nach hinten wird neu gelesen.
    expect(await query.readRecentMetrics(new Date(TEN + 1).toISOString())).toEqual([]);
    expect(await query.readRecentMetrics(new Date(TEN - 1).toISOString())).toEqual([]);

    await query.insertMetrics([row('neu', TEN)]);
    expect((await query.readRecentMetrics(since)).map((metric) => metric.scope)).toEqual(['neu']);
  });
});
