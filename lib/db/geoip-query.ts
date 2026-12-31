/**
 * Die Angaben zu einer IP-Tabelle ohne die Tabelle selbst.
 *
 * Die steht gepackt im selben Dokument und ist über ein Megabyte groß. Wer nur Stand und
 * Herkunft anzeigt, soll sie nicht jedes Mal mit aus der Datenbank holen.
 */

import { COLLECTIONS } from '../types';
import { runStatement } from './postgres-driver';
import { tableName } from './sql';

export async function readGeoipInfo<T>(id: string): Promise<(Omit<T, 'payload'> & { stored: boolean }) | null> {
  const rows = await runStatement<{ data: Omit<T, 'payload'>; stored: boolean }>(COLLECTIONS.GEOIP_TABLE, {
    text:
      `select data - 'payload' as data, coalesce(data->>'payload', '') <> '' as stored ` +
      `from ${tableName(COLLECTIONS.GEOIP_TABLE)} where id = $1::text`,
    params: [id],
  });
  return rows[0] ? { ...rows[0].data, stored: rows[0].stored } : null;
}
