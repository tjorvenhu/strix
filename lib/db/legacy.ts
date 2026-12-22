/**
 * Die Datenbank einer Installation aus der Zeit vor der Umbenennung (`bin/legacy-name.mjs`).
 */

import postgres from 'postgres';
import { OLD_NAME } from '@/bin/legacy-name.mjs';
import { COLLECTIONS } from '../types';
import { databaseTarget, sql } from './postgres-driver';

/** Ein Benutzer kann sich nicht selbst umbenennen, also legt er einen an, der es tut. */
const HELPER_ROLE = 'tyto_umzug';

/**
 * Datenbank und Benutzer umbenennen, wenn der Ordner von Postgres noch aus einer solchen
 * Installation stammt. Postgres liest `POSTGRES_DB` nur beim ersten Start: die neue
 * Compose-Datei benennt darin nichts um.
 *
 * Jeder Schritt sieht erst nach, ob er schon getan ist. Bricht einer ab, macht der nächste
 * Versuch dort weiter.
 */
export async function renameOldDatabase(): Promise<boolean> {
  const target = databaseTarget();
  if ('url' in target || target.username === OLD_NAME || target.database === OLD_NAME) return false;

  const as = async <T>(username: string, work: (db: postgres.Sql) => Promise<T>): Promise<T | null> => {
    const db = postgres({ host: target.host, database: 'postgres', username, max: 1, connect_timeout: 5, onnotice: () => {} });
    try {
      await db`select 1`;
    } catch {
      await db.end({ timeout: 1 });
      return null;
    }
    try {
      return await work(db);
    } finally {
      await db.end({ timeout: 5 });
    }
  };

  await as(OLD_NAME, async (db) => {
    const [helper] = await db`select 1 from pg_roles where rolname = ${HELPER_ROLE}`;
    if (!helper) await db`create role ${db(HELPER_ROLE)} superuser login`;
  });

  const renamed = await as(HELPER_ROLE, async (db) => {
    const has = async (table: 'pg_database' | 'pg_roles', name: string) =>
      (table === 'pg_database'
        ? await db`select 1 from pg_database where datname = ${name}`
        : await db`select 1 from pg_roles where rolname = ${name}`
      ).length > 0;
    if ((await has('pg_database', OLD_NAME)) && !(await has('pg_database', target.database))) {
      await db`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${OLD_NAME}`;
      await db`alter database ${db(OLD_NAME)} rename to ${db(target.database)}`;
    }
    if ((await has('pg_roles', OLD_NAME)) && !(await has('pg_roles', target.username))) {
      await db`select pg_terminate_backend(pid) from pg_stat_activity where usename = ${OLD_NAME}`;
      await db`alter role ${db(OLD_NAME)} rename to ${db(target.username)}`;
    }
    return true;
  });
  if (!renamed) return false;

  await as(target.username, (db) => db`drop role if exists ${db(HELPER_ROLE)}`);
  return true;
}

/** Wo der frühere Name als Wert in einem Dokument steht. */
export async function renameInDocuments(): Promise<void> {
  const db = sql();
  await db`
    update ${db(COLLECTIONS.UPDATE_RUNS)} set data = jsonb_set(data, '{component}', '"tyto"')
    where data->>'component' = ${OLD_NAME}`;
  // Der Stand der letzten Suche entsteht mit der nächsten neu.
  await db`delete from ${db(COLLECTIONS.UPDATE_STATE)} where id = ${OLD_NAME}`;
  await db`
    update ${db(COLLECTIONS.PAGE_DESIGN)} set data = jsonb_set(data, '{logo,kind}', '"tyto"')
    where data->'logo'->>'kind' = ${OLD_NAME}`;
}
