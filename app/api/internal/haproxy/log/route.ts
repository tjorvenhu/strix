import { requireServiceToken } from '@/lib/service-auth';
import { ok, handleError } from '@/lib/api';
import { logQuery, readHaproxyLog } from '@/lib/haproxy/log-read';

/**
 * Die letzten Zeilen des HAProxy-Logs, wie unter „Reverse-Proxy → Logs":
 * `?lines=` (bis 2000), `?filter=` (`all`, `requests`, `2xx` … `5xx`,
 * `system`, `problems`), `?q=` Suche. Ohne Audit, wie jede lesende Route.
 */
export async function GET(request: Request) {
  try {
    await requireServiceToken(request);
    return ok(await readHaproxyLog(logQuery(request)));
  } catch (err) {
    return handleError(err);
  }
}
