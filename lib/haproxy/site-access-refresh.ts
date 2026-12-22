/**
 * `haproxy.cfg` an die Konten angleichen: ein neues Passwort oder ein entferntes Konto soll
 * auch vor den Websites gelten, die nur bestimmte Benutzer erreichen (`user-lock.ts`).
 *
 * Angestoßen nach jeder Handlung an Konten (`onDataChange`) und dazu alle fünf Minuten:
 * `strix-admin reset-password` läuft am Server vorbei und schreibt kein Protokoll.
 */

import { localServer } from '../helpers';
import { siteAccessOutdated } from '../auth/site-access';
import { isReplica } from '../sync/role';
import { withConfigOrigin } from './config-version-store';
import { updateSiteAccess } from './provision';

const DEBOUNCE_MS = 1_500;

const memory = globalThis as typeof globalThis & {
  __strixAccessRefresh?: { running: boolean; again: boolean; timer: ReturnType<typeof setTimeout> | null };
};
const state = (memory.__strixAccessRefresh ??= { running: false, again: false, timer: null });

/** Wirft nie. Was scheitert, versucht die nächste regelmäßige Prüfung erneut. */
export async function refreshSiteAccess(): Promise<void> {
  if (state.running) {
    state.again = true;
    return;
  }
  state.running = true;
  try {
    // Auf einem Folgeknoten kommt die Datei fertig vom Hauptknoten.
    if (!(await siteAccessOutdated()) || (await isReplica())) return;
    const result = await withConfigOrigin({ cause: 'users', by: null, subject: null, runId: null }, () =>
      updateSiteAccess(localServer())
    );
    const failed = result.steps.find((step) => !step.ok);
    if (failed) console.error(`[benutzer] Anmeldungen nicht angeglichen: ${failed.label}: ${failed.detail ?? ''}`);
  } catch (err) {
    console.error('[benutzer] Anmeldungen nicht angeglichen:', err instanceof Error ? err.message : err);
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
