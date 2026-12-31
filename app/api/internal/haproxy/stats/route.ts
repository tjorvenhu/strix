import { requireServiceToken } from '@/lib/service-auth';
import { ok, handleError } from '@/lib/api';
import { readStatsOverview, statsQuery } from '@/lib/haproxy/stats-overview';

/**
 * Die Zeitreihe des Reverse-Proxys aus der Datenbank (jede Minute gesammelt):
 * `?hours=` (1 bis 336, Vorgabe 24, mehr wird gekürzt), `?scope=` ein Backend. Dieselbe Funktion
 * wie die Statistik-Seite und `get_traffic_stats`, dieselbe Antwort wie
 * `/api/haproxy/stats`.
 */
export async function GET(request: Request) {
  try {
    await requireServiceToken(request);    return ok(await readStatsOverview(statsQuery(request)));
  } catch (err) {
    return handleError(err);
  }
}
