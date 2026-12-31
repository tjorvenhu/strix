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
import { getSettings } from '../settings';
import { activeAddresses, capGrants, endGrant, listGrants } from './grants';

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

/** Die Freischaltungen, die mit dieser Fassung gelten, und die übrigen. */
async function sortGrants(text: string): Promise<{ over: PortalGrant[];  grants: PortalGrant[]; members: ReadonlyMap<string, readonly string[]> }> {
  const all = await listGrants();
  if (all.length === 0) return { over: [], grants: [], members: new Map() };
  const [on, { generations, groups }] = [portalIsOn(text), await accessContext()];
  const now = Date.now();
  const holds = (grant: PortalGrant) =>
    on && generations.get(grant.userId) === grant.generation && Date.parse(grant.signedInUntil) > now && activeAddresses(grant, now).length > 0;
  return { grants: all.filter(holds), over: all.filter((grant) => !holds(grant)), members: groups };
}

async function writeMap(id: string, content: string): Promise<void> {
  const target = portalMapFile(id);
  await fs.mkdir(PORTAL_DIR, { recursive: true });
  // Umbenannt und nicht überschrieben: HAProxy soll beim Laden nie eine halbe Liste sehen.
  await fs.writeFile(`${target}.strix-new`, content, { mode: 0o644 });
  await fs.rename(`${target}.strix-new`, target);
}

const readMap = (id: string) => fs.readFile(portalMapFile(id), 'utf8').catch(() => null);

const stillOpen = (content: string, now = Date.now() / 1000) => [...parsePortalMap(content)].filter(([, until]) => until > now).map(([address]) => address);

/**
 * Vor jeder Prüfung einer Konfiguration: HAProxy lehnt sie ab, wenn eine Liste fehlt. `text` ist die
 * Fassung, die gleich gilt. Der laufende Prozess erfährt nichts, er lädt sie danach ohnehin. Gelöscht wird
 * auch nichts: HAProxy kann sie noch ablehnen. Aufräumen und trennen tut danach `syncPortal`.
 */
export async function ensurePortalFiles(text: string): Promise<void> {
  if (portalEntries(text).length === 0) return;
  await alone(async () => {
    const { grants, members } = await sortGrants(text);
    for (const [id, map] of portalMaps(portalEntries(text), grants, members)) {
      const content = renderPortalMap(map);
      if ((await readMap(id)) !== content) await writeMap(id, content);
    }
  });
}

/**
 * Die gültige Fassung, `null`: nicht zu lesen oder eben halb geschrieben (`cp` leert die Datei zuerst). Als
 * „kein Portal“ gelesen, wären alle Freischaltungen weg. Ohne Zeilenende am Schluss lädt HAProxy sie auch nicht.
 */
async function readWholeConfig(): Promise<string | null> {
  const text = await fs.readFile(HAPROXY_CFG, 'utf8').catch(() => null);
  return text !== null && /^frontend\s/m.test(text) && text.endsWith('\n') ? text : null;
}

/**
 * Den Stand angleichen. Wirft nie: scheitert etwas, versucht es der nächste Takt, und eine
 * Freischaltung endet auch ohne ihn.
 */
export async function syncPortal(): Promise<void> {
  try {
    await alone(async () => {
      const text = await readWholeConfig();
      if (text === null) return;
      // Bei jedem Angleichen und nicht nur beim Ändern: auf einem Folgeknoten kommt die Dauer mit dem Abgleich.
      await capGrants((await getSettings()).portalMinutes);
      const { grants, over, members } = await sortGrants(text);
      const maps = portalMaps(portalEntries(text), grants, members);
      const ended = new Map<string, string[]>();
      for (const [id, map] of maps) {
        const content = renderPortalMap(map);
        const before = await readMap(id);
        // Die Datei kann schon stimmen (`ensurePortalFiles`). Offen sind Verbindungen aus dem Stand davor.
        const gone = stillOpen(applied.get(id) ?? before ?? '').filter((address) => !map.has(address));
        if (gone.length > 0) ended.set(id, gone);
        if (before !== content) await writeMap(id, content);
        if (before === content && applied.get(id) === content) continue;
        if (await replaceMap(askHaproxy, portalMapFile(id), content)) applied.set(id, content);
        else applied.delete(id);
      }
      // An einem Eintrag, für den niemand mehr ausgewählt ist.
      for (const [id, content] of applied) {
        if (maps.has(id)) continue;
        ended.set(id, stillOpen(content));
        applied.delete(id);
      }
      await Promise.all(over.map((grant) => endGrant(grant.$id)));
      if (ended.size > 0) await cutConnections([askHaproxy, ...(await oldWorkers(askMaster))], text, ended);
    });
  } catch (err) {
    console.error('[portal] Freischaltungen nicht angeglichen:', err instanceof Error ? err.message : err);
  }
}
