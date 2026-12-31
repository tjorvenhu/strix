import { requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { logQuery, readHaproxyLog } from '@/lib/haproxy/log-read';

/**
 * Die letzten Zeilen des HAProxy-Logs für die Seite „Reverse-Proxy → Logs".
 * Was gelesen wird und warum `exists` und der Mitschnitt mitgehen:
 * `lib/haproxy/log-read.ts`.
 */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await readHaproxyLog(logQuery(request)));
  } catch (err) {
    return handleError(err);
  }
}
