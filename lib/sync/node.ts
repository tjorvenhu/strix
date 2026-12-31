/**
 * Was dieser Knoten über sich weiß: die Angaben, an denen der Abgleich
 * vergleicht (Fassungen, Art der Installation), und die Auskunft, die
 * er einer Gegenstelle gibt.
 */

import { localServer } from '../helpers';
import { STRIX_VERSION } from '../version';
import { getSettings } from '../settings';
import { probeProxy } from '../haproxy/provision';
import { ROOT_DIRS, localFingerprint } from './bundle';
import { localDataFingerprint } from './data-collect';
import { localLookFingerprint } from './look-store';
import { getSyncSettings, type SyncSettings } from './store';
import { SYNC_PROTOCOL, type ApplyState, type NodeReport } from './types';

export { STRIX_VERSION };

export function nodeName(): string {
  return localServer().name;
}

const versionCache = globalThis as unknown as { __strixSyncHaproxyVersion?: { at: number; value: string } };
const VERSION_CACHE_MS = 60_000;

/**
 * Die Fassung von HAProxy. `null` heißt unbekannt: der Container antwortet
 * gerade nicht. Eine Minute gemerkt: während ein Folgeknoten anwendet, fragt
 * der Hauptknoten alle anderthalb Sekunden nach der Auskunft, und die Fassung
 * ändert sich nur mit einem Update.
 */
export async function haproxyVersion(): Promise<string | null> {
  const cached = versionCache.__strixSyncHaproxyVersion;
  if (cached && Date.now() - cached.at < VERSION_CACHE_MS) return cached.value;
  try {
    const value = (await probeProxy(localServer())).version;
    if (value) versionCache.__strixSyncHaproxyVersion = { at: Date.now(), value };
    return value;
  } catch {
    return null;
  }
}

/** Ob die Dateien noch so liegen wie nach dem letzten Abgleich. `null`: nicht zu sagen. */
export function filesIntact(settings: Pick<SyncSettings, 'applied'>): boolean | null {
  if (!settings.applied) return null;
  try {
    return localFingerprint(ROOT_DIRS) === settings.applied.localFingerprint;
  } catch {
    return null;
  }
}

/**
 * Ob Konten, Einstellungen, Zonen und API-Keys noch so in der Datenbank stehen
 * wie nach dem letzten Abgleich. `null`: nicht zu sagen, oder es wurde noch
 * kein Datenteil übernommen.
 */
export async function dataIntact(settings: Pick<SyncSettings, 'applied'>): Promise<boolean | null> {
  const expected = settings.applied?.localDataFingerprint;
  if (!expected) return null;
  try {
    if ((await localDataFingerprint()) !== expected) return false;
    const look = settings.applied?.localLookFingerprint;
    return !look || (await localLookFingerprint()) === look;
  } catch {
    return null;
  }
}

export async function nodeReport(apply: ApplyState | null): Promise<NodeReport> {
  const [sync, settings, version] = await Promise.all([getSyncSettings(), getSettings(), haproxyVersion()]);
  // Während des Anwendens ist mitten im Tausch nichts darüber zu sagen, und der
  // Hauptknoten fragt alle anderthalb Sekunden: jedes Mal läse das alle Dateien.
  const settled = sync.role === 'replica' && apply?.state !== 'running';
  return {
    protocol: SYNC_PROTOCOL,
    nodeId: sync.nodeId,
    name: nodeName(),
    role: sync.role,
    strixVersion: STRIX_VERSION,
    haproxyVersion: version,
    exposure: settings.exposure,
    primary: sync.primary,
    applied: sync.applied
      ? {
          fingerprint: sync.applied.fingerprint,
          seq: sync.applied.seq,
          at: sync.applied.at,
          data: sync.applied.dataFingerprint ?? null,
          look: sync.applied.lookFingerprint ?? null,
        }
      : null,
    // Nur ein Folgeknoten hat einen Stand, der von woanders kommt.
    intact: settled ? filesIntact(sync) : null,
    dataIntact: settled ? await dataIntact(sync) : null,
    apply,
  };
}
