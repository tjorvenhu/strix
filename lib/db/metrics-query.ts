/**
 * Die Zeitreihe von HAProxy (`haproxy_metrics`): lesen, zusammenzählen, eine Runde schreiben.
 *
 * Eigenes SQL und nicht `listAll`: je Abschnitt entsteht jede Minute eine Zeile, bei dreißig
 * Zielen sind das in vierzehn Tagen über eine halbe Million. Zusammengezählt wird deshalb in der
 * Datenbank, über die Leitung geht je Abschnitt und Fenster eine Zeile.
 *
 * Wie in `audit-query.ts` entstehen die Anweisungen ohne Verbindung: Namen stehen fest im
 * Text, Werte sind Parameter.
 */

import { GAUGE, SUMMED, WEIGHTED } from '../haproxy/stats-series';
import { COLLECTIONS, type HaproxyMetric } from '../types';
import { runStatement } from './postgres-driver';
import { uniqueId } from './query';
import { tableName, textExpression, type Statement } from './sql';

type Weighted = (typeof WEIGHTED)[number];

/**
 * Ein Fenster. `scope` nennt den Abschnitt, `null` sind alle seiner Sorte zusammen.
 *
 * Mittelwerte stehen als Bruch da: teilen darf erst, wer alles addiert hat.
 */
export type MetricSlot = {
  kind: 'frontend' | 'backend';
  scope: string | null;
  /** Beginn des Fensters in ms. */
  at: number;
  /** Wie viele Runden des Sammlers darin liegen. */
  rounds: number;
} & Record<(typeof SUMMED)[number] | (typeof GAUGE)[number], number | null> &
  Record<`${Weighted}Top` | `${Weighted}Weight`, number | null>;

const NUMBERS = [...SUMMED, ...GAUGE, ...WEIGHTED];
const RECORD =
  `jsonb_to_record(data) as r(kind text, scope text, "collectedAt" text, ` +
  `${NUMBERS.map((field) => `"${field}" float8`).join(', ')})`;
const COLLECTED = textExpression('collectedAt');

/** Die Fenster von `from` (einschließlich) bis `to` (ausschließlich), je `width` ms breit. */
export function metricSlotsSql(from: number, to: number, width: number): Statement {
  const weighted = WEIGHTED.flatMap((field) => [
    `sum(r."${field}" * coalesce(r.requests, 1)) as "${field}Top"`,
    `sum(case when r."${field}" is not null then coalesce(r.requests, 1) end) as "${field}Weight"`,
  ]);
  const text =
    `select r.kind, r.scope, ` +
    `floor(extract(epoch from r."collectedAt"::timestamptz) * 1000 / $3::text::numeric)::float8 as slot, ` +
    `count(distinct r."collectedAt")::int as rounds, ` +
    `${[...SUMMED, ...GAUGE].map((field) => `sum(r."${field}") as "${field}"`).join(', ')}, ${weighted.join(', ')} ` +
    `from ${tableName(COLLECTIONS.HAPROXY_METRICS)}, ${RECORD} ` +
    `where ${COLLECTED} >= $1::text and ${COLLECTED} < $2::text ` +
    `group by grouping sets ((1, 2, 3), (1, 3))`;
  return { text, params: [new Date(from).toISOString(), new Date(to).toISOString(), String(width)] };
}

export async function readMetricSlots(from: number, to: number, width: number): Promise<MetricSlot[]> {
  if (from >= to) return [];
  const rows = await runStatement<Omit<MetricSlot, 'at'> & { slot: number }>(
    COLLECTIONS.HAPROXY_METRICS,
    metricSlotsSql(from, to, width)
  );
  return rows.map(({ slot, ...row }) => ({ ...row, at: slot * width }));
}

/** Die einzelnen Zeilen seit `since`, für die Live-Kennzahlen. Mit `scope` nur dieser Dienst. */
export async function readRecentMetrics(since: string, scope?: string): Promise<HaproxyMetric[]> {
  const only = scope ? ` and data->>'kind' = 'backend' and ${textExpression('scope')} = $2::text` : '';
  const rows = await runStatement<{ data: HaproxyMetric }>(COLLECTIONS.HAPROXY_METRICS, {
    text: `select data from ${tableName(COLLECTIONS.HAPROXY_METRICS)} where ${COLLECTED} >= $1::text${only}`,
    params: scope ? [since, scope] : [since],
  });
  return rows.map((row) => row.data);
}

/** Eine Runde in einer Anweisung: eine Zeile je Abschnitt einzeln wäre jede Minute ein Schreibvorgang je Ziel. */
export async function insertMetrics(metrics: Omit<HaproxyMetric, '$id' | '$createdAt' | '$updatedAt'>[]): Promise<void> {
  if (metrics.length === 0) return;
  const now = new Date().toISOString();
  await runStatement(COLLECTIONS.HAPROXY_METRICS, {
    text:
      `insert into ${tableName(COLLECTIONS.HAPROXY_METRICS)} (id, created_at, updated_at, data) ` +
      `select row->>'id', $1::text::timestamptz, $1::text::timestamptz, row->'data' ` +
      `from jsonb_array_elements($2::text::jsonb) as row`,
    params: [now, JSON.stringify(metrics.map((data) => ({ id: uniqueId(), data })))],
  });
}
