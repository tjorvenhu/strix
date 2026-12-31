/**
 * Was Strix an `haproxy.cfg` nachzieht, ohne dass jemand etwas ändert:
 *
 * - die erlaubten Benutzer: ein neues Passwort oder ein entferntes Konto soll auch vor den Websites
 *   gelten, die nur bestimmte Benutzer erreichen (`user-lock.ts`),
 * - Name, E-Mail und Gruppen der Benutzer, die ein Ziel als Kopfzeilen bekommt. Dafür lädt HAProxy
 *   nicht neu (`user-headers-refresh.ts`),
 * - die Schutzregeln nach einem Update auf die heutige Fassung (`shieldOutdated`). Eine Lücke in der
 *   alten soll nicht offen bleiben, bis jemand zufällig ein Ziel ändert.
 *
 * Angestoßen nach jeder Handlung an Konten (`onDataChange`) und dazu alle fünf Minuten:
 * `strix-admin reset-password` läuft am Server vorbei und schreibt kein Protokoll. Die ersten
 * fünf Minuten nach dem Start bleibt die Datei also, wie sie ist: kommt nach einem gescheiterten
 * Update das alte Abbild zurück, erkennt es seinen Block noch.
 */

import fs from 'node:fs/promises';
import { localServer } from '../helpers';
import { siteAccessOutdated } from '../auth/site-access';
import { isReplica } from '../sync/role';
import { withConfigOrigin } from './config-version-store';
import { FORMER_ADMIN_ACL, HAPROXY_CFG } from './config';
import { alignConfig } from './provision';
import { shieldOutdated } from './shield';
import { refreshUserMap } from './user-headers-refresh';

const DEBOUNCE_MS = 1_500;

const memory = globalThis as typeof globalThis & {
  __strixAccessRefresh?: { running: boolean; again: boolean; timer: ReturnType<typeof setTimeout> | null };
};
const state = (memory.__strixAccessRefresh ??= { running: false, again: false, timer: null });

async function outdated(): Promise<'users' | 'upgrade' | null> {
  if (await siteAccessOutdated()) return 'users';
  const text = await fs.readFile(HAPROXY_CFG, 'utf8').catch(() => '');
  return shieldOutdated(text, FORMER_ADMIN_ACL) ? 'upgrade' : null;
}

/** Wirft nie. Was scheitert, versucht die nächste regelmäßige Prüfung erneut. */
export async function refreshSiteAccess(): Promise<void> {
  if (state.running) {
    state.again = true;
    return;
  }
  state.running = true;
  try {
    // Auf einem Folgeknoten kommt die Datei fertig vom Hauptknoten.
    if (await isReplica()) return;
    const cause = await outdated();
    if (!cause) return void (await refreshUserMap());
    const result = await withConfigOrigin({ cause, by: null, subject: null, runId: null }, () => alignConfig(localServer()));
    const failed = result.steps.find((step) => !step.ok);
    if (failed) console.error(`[haproxy] Konfiguration nicht angeglichen: ${failed.label}: ${failed.detail ?? ''}`);
    else if (cause === 'upgrade') console.log('[haproxy] Schutzregeln auf die heutige Fassung gebracht.');
  } catch (err) {
    console.error('[haproxy] Konfiguration nicht angeglichen:', err instanceof Error ? err.message : err);
  } finally {
    state.running = false;
    if (state.again) {
      state.again = false;
      refreshSiteAccessSoon();
    }
  }
}

export function refreshSiteAccessSoon(): void {
  if (state.timer) clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    state.timer = null;
    void refreshSiteAccess();
  }, DEBOUNCE_MS);
  state.timer.unref?.();
}
