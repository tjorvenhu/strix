/**
 * Die Datenbank-Fassade. Alles geht hier durch, keine Datei außerhalb von
 * `lib/db/` öffnet die Datenbank selbst.
 *
 * Die Fassade spricht in Dokumenten und Collections: `listDocuments`,
 * `listAll`, `getSingleton` und die anderen. Dahinter liegt Postgres, mit
 * Dokumenten als `jsonb` statt einer Spalte je Feld, siehe `postgres-driver.ts`.
 */

import { COLLECTIONS } from '../types';
import { Query, ID, type Predicate } from './query';
import { postgresDriver } from './postgres-driver';
import { NotFoundError, type WithMeta } from './driver';

export { COLLECTIONS, Query, ID };
export type { Predicate, WithMeta };
export { NotFoundError };

export function listDocuments<T>(collectionId: string, queries: Predicate[] = []) {
  return postgresDriver.list<T>(collectionId, queries);
}

export function getDocument<T>(collectionId: string, documentId: string) {
  return postgresDriver.get<T>(collectionId, documentId);
}

/** `null`, wenn es die Zeile nicht gibt. Jeder andere Fehler fliegt weiter: eine Datenbank, die weg ist, hat nichts gelöscht. */
export async function findDocument<T>(collectionId: string, documentId: string): Promise<WithMeta<T> | null> {
  try {
    return await getDocument<T>(collectionId, documentId);
  } catch (err) {
    if (err instanceof NotFoundError) return null;
    throw err;
  }
}

export function createDocument<T>(collectionId: string, data: Partial<T>, id?: string) {
  return postgresDriver.create<T>(collectionId, data, id);
}

export function updateDocument<T>(collectionId: string, documentId: string, data: Partial<T>) {
  return postgresDriver.update<T>(collectionId, documentId, data);
}

/**
 * Ändern, und anlegen, wenn es die Zeile noch nicht gibt. `initial` gilt nur beim Anlegen, für
 * Felder, die `data` nicht nennt.
 */
export async function upsertDocument<T>(
  collectionId: string,
  documentId: string,
  data: Partial<T>,
  initial: Partial<T> = {}
): Promise<WithMeta<T>> {
  try {
    return await updateDocument<T>(collectionId, documentId, data);
  } catch (err) {
    if (!(err instanceof NotFoundError)) throw err;
    return createDocument<T>(collectionId, { ...initial, ...data }, documentId);
  }
}

export function deleteDocument(collectionId: string, documentId: string) {
  return postgresDriver.remove(collectionId, documentId);
}

/** Rows per statement. Far below what `statement_timeout` (`postgres-driver.ts`) allows. */
const DELETE_BATCH = 5000;

/**
 * Delete by criteria — for housekeeping, not for business logic.
 *
 * Returns the number of rows removed. Works in batches: one statement over a
 * large backlog runs into the timeout, removes nothing, and finds an even larger
 * backlog the next day. `Query.limit(n)` removes at most `n` rows instead.
 *
 * Deleting a *specific* document stays `deleteDocument` — this one takes no id
 * and is therefore the wrong tool anywhere a check has to run on the document
 * first.
 */
export async function deleteWhere(collectionId: string, queries: Predicate[]): Promise<number> {
  if (queries.some((q) => q.kind === 'limit')) return postgresDriver.removeWhere(collectionId, queries);
  for (let total = 0; ; ) {
    const removed = await postgresDriver.removeWhere(collectionId, [...queries, Query.limit(DELETE_BATCH)]);
    total += removed;
    if (removed < DELETE_BATCH) return total;
  }
}

/**
 * Read a singleton document, creating it with `defaults` if it does not exist yet.
 * For collections that hold exactly one row.
 */
export async function getSingleton<T>(
  collectionId: string,
  documentId: string,
  defaults: Partial<T>
): Promise<WithMeta<T>> {
  try {
    return await getDocument<T>(collectionId, documentId);
  } catch {
    try {
      return await createDocument<T>(collectionId, defaults, documentId);
    } catch {
      // Lost a create race against a concurrent request — read the winner.
      return await getDocument<T>(collectionId, documentId);
    }
  }
}

/**
 * List every document in a collection, a thousand rows per round.
 *
 * Pages on the primary key and not with `offset`: without a stable order a
 * concurrent update can move a row, and the next page repeats or skips it. And
 * `OFFSET k` makes the server read and discard k rows, so the walk gets quadratic
 * in the row count. `$id` is unique, never reused and already indexed; each page
 * asks for ids greater than the last one seen.
 *
 * A keyset walk has to order by the key it walks, so the caller's own
 * `Query.orderAsc(...)` cannot be honoured. Passing one throws rather than being
 * silently ignored: sort the result instead.
 */
export async function listAll<T>(collectionId: string, queries: Predicate[] = []) {
  if (queries.some((q) => q.kind === 'order')) {
    throw new Error(
      'listAll sortiert selbst nach $id und kann keine eigene Sortierung annehmen — ' +
        'das Ergebnis nach dem Laden sortieren.'
    );
  }

  const out: WithMeta<T>[] = [];

  const page = 1000;
  let after: string | null = null;

  for (;;) {
    const batch: WithMeta<T>[] = await listDocuments<T>(collectionId, [
      ...queries,
      ...(after === null ? [] : [Query.greaterThan('$id', after)]),
      Query.orderAsc('$id'),
      Query.limit(page),
    ]);
    out.push(...batch);
    if (batch.length < page) break;
    after = batch[batch.length - 1].$id;
  }

  return out;
}
