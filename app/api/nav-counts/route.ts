import { requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { pendingUpdateCount } from '@/lib/updates/check';
import { containerInfo, haproxyContainerName } from '@/lib/docker';
import { bouncerContainerName, crowdsecContainerName, crowdsecInstalled } from '@/lib/crowdsec/paths';
import pkg from '@/package.json';

/** Läuft der Container? `null`, wenn Docker nicht antwortet: unbekannt ist nicht „steht". */
async function running(...names: string[]): Promise<boolean | null> {
  try {
    const infos = await Promise.all(names.map((name) => containerInfo(name)));
    return infos.every((info) => info?.running === true);
  } catch {
    return null;
  }
}

/**
 * Was der Rahmen auf jeder Seite zeigt: Zähler der Leiste, Zustände der Kopfzeile,
 * Fassung. Fragt keine Registry, nur den Stand der letzten Prüfung und die Engine
 * auf dieser Maschine.
 */
export async function GET() {
  try {
    await requireSession();
    const [updates, proxy, crowdsec] = await Promise.all([
      pendingUpdateCount(),
      running(haproxyContainerName()),
      crowdsecInstalled() ? running(crowdsecContainerName(), bouncerContainerName()) : undefined,
    ]);
    return ok({
      updates,
      version: pkg.version,
      proxy: { running: proxy },
      crowdsec: crowdsec === undefined ? null : { running: crowdsec },
    });
  } catch (err) {
    return handleError(err);
  }
}
