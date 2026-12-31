import { requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { findRuns } from '@/lib/haproxy/api-actions';
import { parseSteps } from '@/lib/haproxy/runner';

/**
 * Die Historie des Reverse-Proxys, gefiltert und seitenweise.
 *
 * Die einzige, die es gibt: `haproxy.cfg` kennt nur ihren aktuellen Stand, und
 * eine Weiche, die gestern gelöscht wurde, steht dort naturgemäß nicht mehr.
 * Deshalb tragen die Zeilen Domains und Ziele mit, statt sie beim Anzeigen
 * nachzuschlagen — nachschlagen ließe sich genau das nicht mehr, worum es geht.
 *
 * Die Schritte kommen als Feld mit, nicht als String: die Seite zeigt sie
 * aufgeklappt, und ein zweiter Aufruf je Zeile wäre eine Anfrage pro Klick für
 * Daten, die schon da sind.
 */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    const query = new URL(request.url).searchParams;
    const runs = await findRuns(
      {
        serverId: query.get('serverId'),
        status: query.get('status'),
        action: query.get('action'),
        // `?source=api`: der Filter der Seite „API und MCP“. Sie soll zeigen, ob die Pipeline durchkommt.
        mine: query.get('source') === 'api',
        limit: query.get('limit'),
        offset: query.get('offset'),
      },
      { size: 50, max: 200 }
    );

    return ok(runs.map((run) => ({ ...run, steps: parseSteps(run.steps) })));
  } catch (err) {
    return handleError(err);
  }
}
