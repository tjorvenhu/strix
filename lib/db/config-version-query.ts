/**
 * Die Liste der Fassungen von `haproxy.cfg` ohne ihren Inhalt.
 *
 * Er steht verschlüsselt im selben Dokument. Die Seite fragt im Takt nach der Liste und zeigt ihn nie.
 */

import { COLLECTIONS, type HaproxyConfigVersion } from '../types';
import type { WithMeta } from './driver';
import { runStatement, toDoc, type Row } from './postgres-driver';
import { ROW_COLUMNS, tableName, textExpression } from './sql';

export type ConfigVersionInfo = Omit<WithMeta<HaproxyConfigVersion>, 'content'>;

/** Die neueste zuerst. */
export async function readVersionInfos(limit: number): Promise<ConfigVersionInfo[]> {
  const rows = await runStatement<Row>(COLLECTIONS.HAPROXY_VERSIONS, {
    text:
      `select ${ROW_COLUMNS.replace(/\bdata$/, "data - 'content' as data")} from ${tableName(COLLECTIONS.HAPROXY_VERSIONS)} ` +
      `order by ${textExpression('savedAt')} desc limit $1::text::int`,
    params: [String(limit)],
  });
  return rows.map((row) => toDoc<HaproxyConfigVersion>(row));
}

/** Welche dieser Läufe es noch gibt: sie werden früher aufgeräumt als die Fassungen. */
export async function knownRuns(ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await runStatement<{ id: string }>(COLLECTIONS.HAPROXY_RUNS, {
    text: `select id from ${tableName(COLLECTIONS.HAPROXY_RUNS)} where id in (${ids.map((_, index) => `$${index + 1}::text`).join(', ')})`,
    params: [...ids],
  });
  return new Set(rows.map((row) => row.id));
}
