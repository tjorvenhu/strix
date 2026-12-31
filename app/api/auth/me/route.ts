import { ok, handleError, ApiError } from '@/lib/api';
import { msg } from '@/lib/i18n';
import { readSessionView } from '@/lib/session-view';

/**
 * Die Sitzung, in der Form, die `ToolShell` (`ui/tool/ToolShell.tsx`) liest: ohne
 * Sitzung 401, mit `twoFactorPending` zurück zur Anmeldung. `locale` ist die
 * Sprache am Konto, `AppShell` stellt die Oberfläche darauf um.
 */
export async function GET() {
  try {
    const view = await readSessionView();
    if (!view) throw new ApiError(msg('Nicht authentifiziert'), 401);
    return ok(view);
  } catch (err) {
    return handleError(err);
  }
}
