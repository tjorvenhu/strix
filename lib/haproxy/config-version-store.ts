/**
 * Die Fassungen von `haproxy.cfg` in der Datenbank: festhalten, begrenzen, lesen.
 *
 * ── Wann eine Fassung entsteht ──
 *
 * An der einen Stelle, an der die Datei geschrieben wird (`installAndReload` in
 * `provision.ts`), zweimal: davor, falls jemand sie außerhalb von Strix geändert
 * hat, und nach dem gelungenen Reload der neue Stand. Dazu nach einem Abgleich
 * auf einem Folgeknoten (`lib/sync/apply.ts`).
 *
 * ── Je Inhalt eine Zeile ──
 *
 * Kommt ein Stand wieder (zurückgeholt oder von Hand zurückgestellt), rückt
 * seine Zeile nach vorn, statt ein zweites Mal dazustehen. Wann es ihn zum
 * ersten Mal gab, sagt `$createdAt`.
 *
 * ── Der Text ist verschlüsselt ──
 *
 * In der Datei stehen Hashes und Cookie-Werte der Passwortsperren. Er geht nie
 * in ein Protokoll und verlässt Strix nur maskiert (`config-secrets.ts`).
 * Gepackt wird vorher: eine Liste liest die ganzen Zeilen.
 *
 * Ein Fehler hier hält keinen Vorgang auf: das Backup neben der Datei gibt es
 * trotzdem. `captureConfig` meldet ihn mit `false`.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createDocument, deleteDocument, listDocuments, updateDocument, Query } from '../db';
import type { WithMeta } from '../db';
import { decrypt, encrypt, sha256Hex } from '../crypto';
import { buildCommand } from '../shell';
import { sshExec, type SSHConnectionConfig } from '../ssh';
import { COLLECTIONS, type ConfigVersionCause, type HaproxyConfigVersion } from '../types';
import { HAPROXY_CFG } from './config';
import { splitLines } from './line-diff';

export const VERSIONS_KEEP = 50;

export interface ConfigOrigin {
  cause: ConfigVersionCause;
  by: string | null;
  subject: string | null;
  runId: string | null;
}

/**
 * Wer gerade schreibt. Kommt vom Aufrufer (`runner.ts`, `maintenance-actions.ts`)
 * und wird erst tief in `provision.ts` gebraucht. Als Parameter liefe es durch
 * jede Funktion dazwischen. Am `globalThis`, weil Next dieses Modul je Bündel
 * einmal lädt.
 */
const g = globalThis as typeof globalThis & { __strix_config_origin?: AsyncLocalStorage<ConfigOrigin> };
const origins = (g.__strix_config_origin ??= new AsyncLocalStorage<ConfigOrigin>());

export function withConfigOrigin<T>(origin: ConfigOrigin, fn: () => Promise<T>): Promise<T> {
  return origins.run(origin, fn);
}

export function sealConfig(text: string): string {
  return encrypt(gzipSync(Buffer.from(text, 'utf8')).toString('base64'));
}

export function openConfig(content: string): string {
  return gunzipSync(Buffer.from(decrypt(content), 'base64')).toString('utf8');
}

/** `haproxy.cfg`, Zeichen für Zeichen. `null`: nicht lesbar. */
export async function readConfigText(ssh: SSHConnectionConfig): Promise<string | null> {
  const res = await sshExec(ssh, buildCommand(['cat', HAPROXY_CFG]), 30_000).catch(() => null);
  return res && res.code === 0 ? res.stdout : null;
}

/** Alle Fassungen, die neueste zuerst. */
export function listVersions(): Promise<WithMeta<HaproxyConfigVersion>[]> {
  return listDocuments<HaproxyConfigVersion>(COLLECTIONS.HAPROXY_VERSIONS, [
    Query.orderDesc('savedAt'),
    Query.limit(VERSIONS_KEEP),
  ]);
}

async function newest(): Promise<WithMeta<HaproxyConfigVersion> | null> {
  const [row] = await listDocuments<HaproxyConfigVersion>(COLLECTIONS.HAPROXY_VERSIONS, [
    Query.orderDesc('savedAt'),
    Query.limit(1),
  ]);
  return row ?? null;
}

export async function saveVersion(text: string, origin: ConfigOrigin): Promise<void> {
  const sha256 = sha256Hex(text);
  const last = await newest();
  if (last?.sha256 === sha256) return;

  // Nie älter als die vorige: nach einer zurückgestellten Uhr stünde der neue Stand sonst hinten.
  const now = Date.now();
  const savedAt = new Date(last ? Math.max(now, Date.parse(last.savedAt) + 1) : now).toISOString();
  const fields = { ...origin, savedAt };

  const [known] = await listDocuments<HaproxyConfigVersion>(COLLECTIONS.HAPROXY_VERSIONS, [
    Query.equal('sha256', sha256),
    Query.limit(1),
  ]);
  if (known) {
    await updateDocument<HaproxyConfigVersion>(COLLECTIONS.HAPROXY_VERSIONS, known.$id, fields);
    return;
  }
  await createDocument<HaproxyConfigVersion>(COLLECTIONS.HAPROXY_VERSIONS, {
    ...fields,
    sha256,
    lines: splitLines(text).length,
    content: sealConfig(text),
  });

  const surplus = await listDocuments<HaproxyConfigVersion>(COLLECTIONS.HAPROXY_VERSIONS, [
    Query.orderDesc('savedAt'),
    Query.offset(VERSIONS_KEEP),
    Query.limit(VERSIONS_KEEP),
  ]);
  for (const row of surplus) await deleteDocument(COLLECTIONS.HAPROXY_VERSIONS, row.$id);
}

/**
 * Den Stand festhalten, der gerade in der Datei steht. Aufgerufen unter dem Lock.
 *
 * `before`: was gleich ersetzt wird. Ist es die neueste Fassung, passiert
 * nichts, sonst hat sie jemand außerhalb von Strix geändert. Ohne jede Fassung
 * ist es der Stand, mit dem alles anfing: ob von Hand oder von einer älteren
 * Version von Strix, weiß dann niemand.
 */
export async function captureConfig(ssh: SSHConnectionConfig, moment: 'before' | 'after'): Promise<boolean> {
  try {
    const text = await readConfigText(ssh);
    if (text === null) throw new Error(`${HAPROXY_CFG} ist nicht lesbar.`);
    const unknown = { by: null, subject: null, runId: null };
    if (moment === 'before') {
      await saveVersion(text, { cause: (await newest()) ? 'manual' : 'initial', ...unknown });
    } else {
      const origin = origins.getStore();
      if (!origin) throw new Error('Die Herkunft der Fassung fehlt (withConfigOrigin).');
      await saveVersion(text, origin);
    }
    return true;
  } catch (err) {
    console.error('[fassungen] Stand nicht gespeichert:', err instanceof Error ? err.message : err);
    return false;
  }
}
