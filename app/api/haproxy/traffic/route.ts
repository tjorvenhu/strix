import { requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { readTrafficOverview } from '@/lib/haproxy/traffic';

/**
 * Wer auf den Reverse-Proxy zugreift: Adressen, Länder, Pfade, Statuscodes. `?scope=` ein Dienst.
 *
 * Die Ergänzung zu `/api/haproxy/stats`: dort steht, wie viel lief, hier, von wem. Die Zeitreihe
 * kommt aus der Datenbank, das hier aus dem Zugriffslog, und ein Lauf liest bis zu 200 000
 * Zeilen. Ohne Weiteres kommt deshalb die letzte Auswertung, mit `Cache-Control: no-cache` eine neue.
 */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    const backend = new URL(request.url).searchParams.get('scope')?.trim() || undefined;
    const fresh = request.headers.get('cache-control')?.includes('no-cache') ?? false;
    return ok(await readTrafficOverview({ backend, fresh }));
  } catch (err) {
    return handleError(err);
  }
}
