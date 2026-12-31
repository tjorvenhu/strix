import { requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { pendingUpdateCount } from '@/lib/updates/check';
import { containerState, haproxyContainerName } from '@/lib/docker';
import { STRIX_VERSION } from '@/lib/version';

/** Läuft der Container? `null`, wenn Docker nicht antwortet: unbekannt ist nicht „steht". */
async function running(name: string): Promise<boolean | null> {
  try {
    return (await containerState(name))?.running === true;
  } catch {
    return null;
  }
}

/**
 * Was der Rahmen auf jeder Seite zeigt: Zähler der Leiste, Zustände der Kopfzeile,
 * Fassung. Fragt keine Registry, nur den Stand der letzten Prüfung und die Engine
 * auf dieser Maschine.
 */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    const [updates, proxy] = await Promise.all([
      pendingUpdateCount(),
      running(haproxyContainerName()),
    ]);
    return ok({
      updates,
      version: STRIX_VERSION,
      proxy: { running: proxy },
    });
  } catch (err) {
    return handleError(err);
  }
}
