/**
 * IP → Betreiber des Netzes, aus dem Datensatz „IP to ASN Lite“ von DB-IP.
 *
 * Aufbau und Suche wie bei den Ländern (`./format.ts`), nur gehört ein Bereich hier zu einem
 * von rund achtzigtausend Betreibern: der Index braucht mehr als ein Byte, und die Namen stehen
 * vorn in der Datei. Nachgeschlagen wird im Prozess, keine Adresse verlässt den Server.
 *
 * Der Betreiber ist, wem das Netz gehört, nicht unbedingt, bei wem der Besucher Kunde ist.
 */

import {
  pushRanges,
  pushVarint,
  rangeCode,
  readHeader,
  readRanges,
  readTables,
  readVarint,
  UNKNOWN_COUNTRY,
  withHeader,
  type GeoTableMeta,
  type Ranges,
} from './format';

const MAGIC = 'VASN1';

export interface Operator {
  /** Die Nummer des autonomen Systems, ohne `AS`. */
  asn: number;
  name: string;
}

export interface OperatorTable extends GeoTableMeta, Ranges {
  /** An erster Stelle `null`: Bereiche, zu denen der Datensatz nichts sagt. */
  operators: (Operator | null)[];
}

/** Die vierte Spalte. Sie steht in Anführungszeichen, wenn der Name ein Komma enthält. */
function nameIn(line: string): string {
  const raw = line.split(',').slice(3).join(',').trim();
  return raw.startsWith('"') ? raw.slice(1, raw.endsWith('"') ? -1 : undefined).replaceAll('""', '"') : raw;
}

/** Ob eine Datei Betreiber nennt und keine Länder: in der dritten Spalte steht eine Nummer. */
export function listsOperators(csv: string): boolean {
  return /^[0-9a-f.:]+,[0-9a-f.:]+,\d+,/i.test(csv);
}

export function compileOperators(csv: string, meta: GeoTableMeta): { bytes: Uint8Array; count: number; rangeCount: number } {
  const names = new Map<string, string>();
  const { v4, v6 } = readRanges(csv, (cells, line) => {
    const asn = cells[2].trim();
    if (!/^\d{1,10}$/.test(asn)) return null;
    if (!names.has(asn)) names.set(asn, nameIn(line));
    return asn;
  });

  const body: number[] = [];
  const indexOf = new Map([[UNKNOWN_COUNTRY, 0]]);
  const encoder = new TextEncoder();
  pushVarint(body, names.size);
  for (const [asn, name] of names) {
    indexOf.set(asn, indexOf.size);
    pushVarint(body, Number(asn));
    const text = encoder.encode(name);
    pushVarint(body, text.length);
    for (const byte of text) body.push(byte);
  }
  pushRanges(body, v4, v6, (code) => pushVarint(body, indexOf.get(code)!));
  return { bytes: withHeader(MAGIC, meta, body), count: names.size, rangeCount: v4.length + v6.length };
}

export function decodeOperators(bytes: Uint8Array): OperatorTable {
  const { meta, cursor } = readHeader(MAGIC, bytes);
  const decoder = new TextDecoder();
  const count = readVarint(bytes, cursor);
  const operators: (Operator | null)[] = [null];
  for (let i = 0; i < count; i++) {
    const asn = readVarint(bytes, cursor);
    const length = readVarint(bytes, cursor);
    operators.push({ asn, name: decoder.decode(bytes.subarray(cursor.at, cursor.at + length)) });
    cursor.at += length;
  }
  const ranges = readTables(bytes, cursor, (size) => new Uint32Array(size), () => readVarint(bytes, cursor));
  return { ...meta, operators, ...ranges };
}

/** Der Betreiber einer Adresse. `null` heißt unbekannt: keine Tabelle, oder der Datensatz nennt keinen. */
export function lookupOperator(table: OperatorTable | null, ip: string): Operator | null {
  const code = table && rangeCode(table, ip);
  return code === null ? null : (table?.operators[code] ?? null);
}
