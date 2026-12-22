/**
 * Die Sperrlisten holen und ablegen (`blocklists.ts` sagt, was davon angenommen wird).
 *
 * Nach außen geht eine Anfrage nach einer Datei, nichts über diese Installation. Scheitert
 * sie, bleibt die Liste von gestern: eine alte Sperrliste ist besser als keine, und ohne
 * Datei lüde HAProxy die ganze Konfiguration nicht.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { BLOCKLIST_SOURCES, type BlocklistSource } from './blocklist-sources';
import { blocklistContent, parseBlocklist, readBlocklistHead } from './blocklists';
import { blocklistFile, type BlocklistId } from './shield';

const TIMEOUT_MS = 30_000;
const MAX_BYTES = 8 * 1024 * 1024;

export interface BlocklistState {
  id: BlocklistId;
  /** `null`: noch nie geholt. */
  at: string | null;
  entries: number | null;
  /** Warum der letzte Versuch seit dem Start von Strix scheiterte. */
  error: string | null;
}

const memory = globalThis as unknown as { __strixBlocklistErrors?: Map<BlocklistId, string> };
const errors = () => (memory.__strixBlocklistErrors ??= new Map());

function sourceOf(id: BlocklistId): BlocklistSource {
  const source = BLOCKLIST_SOURCES.find((entry) => entry.id === id);
  if (!source) throw new Error(`Unbekannte Sperrliste: ${id}`);
  return source;
}

async function download(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': 'Strix' } });
  if (!res.ok) throw new Error(`${new URL(url).host} antwortet mit ${res.status}.`);
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > MAX_BYTES) throw new Error(`${new URL(url).host} liefert mehr als ${MAX_BYTES / 1024 / 1024} MB.`);
  return body.toString('utf8');
}

/** Holen und schreiben. `true`: es stehen andere Einträge darin als vorher. */
export async function fetchBlocklist(id: BlocklistId, dir?: string): Promise<boolean> {
  const source = sourceOf(id);
  const file = dir ? path.join(dir, path.posix.basename(blocklistFile(id))) : blocklistFile(id);
  try {
    const entries = parseBlocklist((await Promise.all(source.urls.map(download))).join('\n'));
    if (entries.length < source.min) {
      throw new Error(`${source.label} liefert nur ${entries.length} Einträge, erwartet sind mindestens ${source.min}.`);
    }
    const before = await fs.readFile(file, 'utf8').catch(() => null);
    const same = before !== null && before.split('\n').slice(2).join('\n') === `${entries.join('\n')}\n`;
    // Auch ohne Unterschied neu geschrieben: der Kopf nennt, wann zuletzt nachgesehen wurde.
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(`${file}.neu`, blocklistContent(source, entries, new Date()));
    await fs.rename(`${file}.neu`, file);
    errors().delete(id);
    return !same;
  } catch (err) {
    errors().set(id, err instanceof Error ? err.message : String(err));
    throw err;
  }
}

/** Vor einer Prüfung der Konfiguration: jede genannte Liste muss als Datei daliegen. */
export async function ensureBlocklists(ids: readonly BlocklistId[]): Promise<void> {
  for (const id of ids) {
    const present = await fs.stat(blocklistFile(id)).then(
      (stat) => stat.size > 0,
      () => false
    );
    if (!present) await fetchBlocklist(id);
  }
}

export async function blocklistStates(): Promise<BlocklistState[]> {
  return Promise.all(
    BLOCKLIST_SOURCES.map(async ({ id }) => {
      const text = await fs.readFile(blocklistFile(id), 'utf8').catch(() => null);
      const head = text ? readBlocklistHead(text) : null;
      return { id, at: head?.at ?? null, entries: head?.entries ?? null, error: errors().get(id) ?? null };
    })
  );
}
