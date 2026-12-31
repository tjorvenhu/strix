import { requireSession } from '@/lib/session';
import { ApiError, ok, handleError } from '@/lib/api';
import { msg } from '@/lib/i18n';
import { parseTrafficFilter } from '@/lib/haproxy/access-log';
import { readTrafficDetail } from '@/lib/haproxy/traffic';

/**
 * Die Einzelheiten zu einer Zeile der Statistik: `?ip=`, `country`, `backend`, `status`,
 * `method` und `path`, beliebig zusammen. Ohne Filter alle Zugriffe.
 *
 * Anders als die Übersicht gibt sie die Adressen vollständig heraus, soweit die Auswertung
 * sie kennt: hier hat jemand die Liste ausdrücklich geöffnet.
 */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    const filter = parseTrafficFilter(new URL(request.url).searchParams);
    if (!filter) throw new ApiError(msg('Diesen Filter gibt es nicht.'));
    return ok(await readTrafficDetail(filter));
  } catch (err) {
    return handleError(err);
  }
}
