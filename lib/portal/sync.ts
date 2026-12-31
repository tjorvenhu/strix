/**
 * Freischaltungen zu HAProxy bringen: je Eintrag die Datei neben `haproxy.cfg` und dieselbe Liste im
 * laufenden Prozess (`lib/haproxy/portal.ts` sagt, wie HAProxy sie prüft).
 *
 * Gerechnet wird immer der ganze Stand: Freischaltungen, Auswahl am Eintrag, heutiger Stand der Konten
 * und Mitglieder der Gruppen. Deshalb gibt es nur einen Weg hierher, egal ob sich jemand anmeldet, ein
 * Admin eine Freischaltung entfernt, ein Passwort sich ändert oder jemand das Portal ausschaltet.
 *
 * Erst die Datei, dann der Prozess: lädt HAProxy dazwischen neu, liest es schon den neuen Stand.
 */

import fs from 'node:fs/promises';
import { accessContext } from '../auth/site-access';
import { exclusive } from '../exclusive';
import { HAPROXY_CFG, parseHaproxyConfig } from '../haproxy/config';
import {
  parsePortalMap,
  PORTAL_DIR,
  portalEntries,
  portalMapFile,
  portalPageId,
  renderPortalMap,
  type PortalEntry,
  type PortalMap,
} from '../haproxy/portal';
import { cutConnections, oldWorkers } from '../haproxy/portal-runtime';
import { askHaproxy } from '../haproxy/stats-ask';
import { askStatsSocket, replaceMap, type Ask } from '../haproxy/stats-socket';
import type { PortalGrant } from '../types';
import { activeAddresses, endGrant, listGrants } from './grants';

const alone = <T>(task: () => Promise<T>) => exclusive('portal-sync', task);

/** Was HAProxy zuletzt gesagt bekam, je Eintrag. Am Prozess, weil Next Module zweimal lädt. */
const memory = globalThis as typeof globalThis & { __strixPortalApplied?: Map<string, string> };
const applied = (memory.__strixPortalApplied ??= new Map());

const MASTER_SOCKET = process.env.STRIX_MASTER_SOCKET || '/run/haproxy/master.sock';
const askMaster: Ask = (command) => askStatsSocket(MASTER_SOCKET, command, 3000).catch(() => null);

/** Ob die Portalseite da und nicht pausiert ist. */
export function portalIsOn(text: string): boolean {
  const id = portalPageId(text);
  return id !== null && parseHaproxyConfig(text).some((service) => service.id === id && service.portalPage && !service.paused);
}

/** Die Listen je Eintrag. Rein. Teilen sich zwei Personen eine Adresse, gilt das spätere Ende. */
export function portalMaps(
  entries: readonly PortalEntry[],
  grants: readonly PortalGrant[],
  members: ReadonlyMap<string, readonly string[]>,
  now = Date.now()
): Map<string, PortalMap> {
  return new Map(
    entries.map((entry) => {
      const allowed = new Set([...entry.users, ...entry.groups.flatMap((group) => members.get(group) ?? [])]);
      const map = new Map<string, number>();
      for (const grant of grants) {
        if (!allowed.has(grant.userId)) continue;
        for (const { address, until } of activeAddresses(grant, now)) {
          map.set(address, Math.max(map.get(address) ?? 0, Math.floor(Date.parse(until) / 1000)));
        }
      }
      return [entry.id, map];
    })
  );
}

/** Die Freischaltungen, die noch gelten. Die übrigen gehen aus der Datenbank. */
async function validGrants(text: string): Promise<{ grants: PortalGrant[]; members: ReadonlyMap<string, readonly string[]> }> {
  const all = await listGrants();
  if (all.length === 0) return { grants: [], members: new Map() };
  const [on, { generations, groups }] = [portalIsOn(text), await accessContext()];
  const now = Date.now();
  const holds = (grant: PortalGrant) =>
    on && generations.get(grant.userId) === grant.generation && Date.parse(grant.signedInUntil) > now && activeAddresses(grant, now).length > 0;
  const grants = all.filter(holds);
  await Promise.all(all.filter((grant) => !holds(grant)).map((grant) => endGrant(grant.$id)));
  return { grants, members: groups };
}

async function writeMap(id: string, content: string): Promise<void> {
  const target = portalMapFile(id);
  await fs.mkdir(PORTAL_DIR, { recursive: true });
  // Umbenannt und nicht überschrieben: HAProxy soll beim Laden nie eine halbe Liste sehen.
  await fs.writeFile(`${target}.strix-new`, content, { mode: 0o644 });
  await fs.rename(`${target}.strix-new`, target);
}

const readMap = (id: string) => fs.readFile(portalMapFile(id), 'utf8').catch(() => null);

async function mapsFor(text: string): Promise<Map<string, PortalMap>> {
  const { grants, members } = await validGrants(text);
  return portalMaps(portalEntries(text), grants, members);
}

/**
 * Vor jeder Prüfung einer Konfiguration: HAProxy lehnt sie ab, wenn eine Liste fehlt. `text` ist die
 * Fassung, die gleich gilt. Der laufende Prozess erfährt nichts, er lädt sie danach ohnehin.
 */
export async function ensurePortalFiles(text: string): Promise<void> {
  if (portalEntries(text).length === 0) return;
  await alone(async () => {
    for (const [id, map] of await mapsFor(text)) {
      const content = renderPortalMap(map);
      if ((await readMap(id)) !== content) await writeMap(id, content);
    }
  });
}

/**
 * Den Stand angleichen. Wirft nie: scheitert etwas, versucht es der nächste Takt, und eine
 * Freischaltung endet auch ohne ihn.
 */
export async function syncPortal(): Promise<void> {
  try {
    await alone(async () => {
      const text = await fs.readFile(HAPROXY_CFG, 'utf8').catch(() => '');
      const ended = new Map<string, string[]>();
      for (const [id, map] of await mapsFor(text)) {
        const content = renderPortalMap(map);
        const before = await readMap(id);
        if (before !== content) {
          const now = Date.now() / 1000;
          const gone = [...parsePortalMap(before ?? '')].filter(([address, until]) => until > now && !map.has(address));
          if (gone.length > 0) ended.set(id, gone.map(([address]) => address));
          await writeMap(id, content);
        }
        if (before === content && applied.get(id) === content) continue;
        if (await replaceMap(askHaproxy, portalMapFile(id), content)) applied.set(id, content);
        else applied.delete(id);
      }
      if (ended.size > 0) await cutConnections([askHaproxy, ...(await oldWorkers(askMaster))], text, ended);
    });
  } catch (err) {
    console.error('[portal] Freischaltungen nicht angeglichen:', err instanceof Error ? err.message : err);
  }
}
