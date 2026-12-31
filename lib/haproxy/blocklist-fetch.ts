/**
 * Die Sperrlisten holen und ablegen (`blocklists.ts` sagt, was davon angenommen wird).
 *
 * Nach außen geht eine Anfrage nach einer Datei, nichts über diese Installation. Scheitert
 * sie, bleibt die Liste von gestern: eine alte Sperrliste ist besser als keine, und ohne
 * Datei lüde HAProxy die ganze Konfiguration nicht.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fetchNetworks } from '../geoip/fetch-networks';
import { NETWORK_SOURCES } from '../geoip/network-sources';
import { getSettings } from '../settings';
import { ownAddresses } from '../setup/address';
import { BLOCKLIST_SOURCES } from './blocklist-sources';
import { blockEntry, blocklistContent, readBlocklistHead } from './blocklists';
import { surfaceHost } from './protected';
import { blocklistFile, type BlocklistId, type ListFileId } from './shield';

export interface BlocklistState {
  id: BlocklistId;
  /** `null`: noch nie geholt. */
  at: string | null;
  entries: number | null;
  /** Warum der letzte Versuch seit dem Start von Strix scheiterte. */
  error: string | null;
}

const memory = globalThis as unknown as { __strixBlocklistErrors?: Map<ListFileId, string> };
const errors = () => (memory.__strixBlocklistErrors ??= new Map());

/** Wer durchkommt, auch wenn VPN und Rechenzentren gesperrt sind: Suchmaschinen, iCloud Privat-Relay und dieser Server selbst. */
async function knownVisitors(): Promise<string[]> {
  const { search, relay } = NETWORK_SOURCES;
  const [engines, icloud, own] = await Promise.all([
    fetchNetworks(search, search.label),
    fetchNetworks(relay, relay.label),
    getSettings().then(({ publicUrl }) => ownAddresses(surfaceHost(publicUrl))),
  ]);
  // Private Adressen stehen auf keiner Liste und brauchen keine Ausnahme.
  return [...own.filter((address) => blockEntry(address) !== null).sort(), ...engines, ...icloud];
}

async function read(id: ListFileId): Promise<{ homepage: string; entries: string[] }> {
  if (id === 'known') {
    return { homepage: `${NETWORK_SOURCES.search.homepage} ${NETWORK_SOURCES.relay.homepage}`, entries: await knownVisitors() };
  }
  const source = BLOCKLIST_SOURCES.find((entry) => entry.id === id);
  if (!source) throw new Error(`Unbekannte Sperrliste: ${id}`);
  return { homepage: source.homepage, entries: await fetchNetworks(source, source.label) };
}

/** Holen und schreiben. `true`: es stehen andere Einträge darin als vorher. */
export async function fetchBlocklist(id: ListFileId, dir?: string): Promise<boolean> {
  const file = dir ? path.join(dir, path.posix.basename(blocklistFile(id))) : blocklistFile(id);
  try {
    const { homepage, entries } = await read(id);
    const before = await fs.readFile(file, 'utf8').catch(() => null);
    const same = before !== null && before.split('\n').slice(2).join('\n') === `${entries.join('\n')}\n`;
    // Auch ohne Unterschied neu geschrieben: der Kopf nennt, wann zuletzt nachgesehen wurde.
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(`${file}.neu`, blocklistContent(homepage, entries, new Date()));
    await fs.rename(`${file}.neu`, file);
    errors().delete(id);
    return !same;
  } catch (err) {
    errors().set(id, err instanceof Error ? err.message : String(err));
    throw err;
  }
}

/** Vor einer Prüfung der Konfiguration: jede genannte Liste muss als Datei daliegen. */
export async function ensureBlocklists(ids: readonly ListFileId[]): Promise<void> {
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
