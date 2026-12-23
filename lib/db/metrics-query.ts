/**
 * Der Verkehr je Abschnitt, in der Datenbank zusammengezählt.
 *
 * Eigenes SQL und nicht `readHaproxyMetrics`: für die Liste „Ziele“ braucht es von
 * jedem Ziel 24 Stunden im Minutentakt, das sind bei fünfzig Zielen über
 * siebzigtausend Zeilen, und die Seite fragt jede Minute. Über die Leitung gehen so je
 * Ziel vierundzwanzig.
 *
 * Wie in `audit-query.ts` entsteht die Anweisung ohne Verbindung: Namen stehen fest im
 * Text, Werte sind Parameter.
 */

import { COLLECTIONS } from '../types';
import { runStatement } from './postgres-driver';
import { numberExpression, tableName, textExpression, type Statement } from './sql';

/** Ein Abschnitt in einem Fenster. `slot` zählt von `since` an. */
export interface MetricSlot {
  scope: string;
  slot: number;
  requests: number | null;
  http5xx: number | null;
  bytesKb: number | null;
  /** Antwortzeit mal Anfragen, und die Anfragen dazu: teilen darf erst, wer alles addiert hat. */
  responseTop: number | null;
  responseBottom: number | null;
}

export function backendSlotsSql(since: string, slotSeconds: number): Statement {
  const requests = numberExpression('requests');
  const response = numberExpression('responseMs');
  const weight = `case when ${response} is not null then coalesce(${requests}, 1) end`;
  const text =
    `select data->>'scope' as scope, ` +
    `floor(extract(epoch from (data->>'collectedAt')::timestamptz - $1::text::timestamptz) / $2::text::numeric)::int as slot, ` +
    `sum(${requests}) as requests, sum(${numberExpression('http5xx')}) as "http5xx", ` +
    `sum(coalesce(${numberExpression('bytesInKb')}, ${numberExpression('bytesOutKb')}) + ` +
    `case when ${numberExpression('bytesInKb')} is null then 0 else coalesce(${numberExpression('bytesOutKb')}, 0) end) as "bytesKb", ` +
    `sum(${response} * ${weight}) as "responseTop", sum(${weight}) as "responseBottom" ` +
    `from ${tableName(COLLECTIONS.HAPROXY_METRICS)} ` +
    `where ${textExpression('collectedAt')} >= $1::text and data->>'kind' = 'backend' group by 1, 2`;
  return { text, params: [since, String(slotSeconds)] };
}

const FIELDS = ['requests', 'http5xx', 'bytesKb', 'responseTop', 'responseBottom'] as const;

export async function readBackendSlots(since: string, slotSeconds: number): Promise<MetricSlot[]> {
  const rows = await runStatement<Record<string, string | number | null>>(
    COLLECTIONS.HAPROXY_METRICS,
    backendSlotsSql(since, slotSeconds)
  );
  return rows.map((row) => {
    const out = { scope: String(row.scope), slot: Number(row.slot) } as MetricSlot;
    // `numeric` kommt als Text an.
    for (const field of FIELDS) out[field] = row[field] === null ? null : Number(row[field]);
    return out;
  });
}
