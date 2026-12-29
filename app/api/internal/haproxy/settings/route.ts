import { idempotent } from '@/lib/idempotency';
import { requireServiceToken } from '@/lib/service-auth';
import { ok, handleError, jsonBody } from '@/lib/api';
import { serviceActor } from '@/lib/audit';
import { haproxyActor } from '@/lib/haproxy/internal';
import { getProxySettings, patchProxySettings } from '@/lib/haproxy/api-actions';

/**
 * Was keinem Dienst gehört, sondern der ganzen Konfiguration: die Zeilen unter
 * `# Globale HTTPS-Settings`, der Zugriffsschutz und die Schutzregeln. Wer an ein
 * gesperrtes Ziel darf, steht am Ziel (`allowedIps`).
 *
 * In der Antwort von GET steht auch `editable` (`false`: der Marker fehlt). Die Logik steht in `lib/haproxy/api-actions.ts`.
 */

export async function GET(request: Request) {
  try {
    await requireServiceToken(request);
    return ok(await getProxySettings(new URL(request.url).searchParams.get('serverId')));
  } catch (err) {
    return handleError(err);
  }
}

/**
 * Die Einstellungen ändern.
 *
 * **Was nicht im Rumpf steht, bleibt stehen** — anders als beim Dialog, der
 * immer alles schickt, weil alles auf dem Bildschirm steht. Ein Aufruf, der eine
 * Adresse sperrt, soll nicht nebenbei HSTS abschalten.
 *
 * Wie bei einem Dienst antwortet die Route mit der Lauf-ID: geprüft, eingesetzt
 * und reloadet wird abgekoppelt, über denselben Weg (Lock, Prüfsumme,
 * `haproxy -c`, Backup, Reload) — nur ohne Zertifikat.
 */
export const PATCH = idempotent(async (request: Request) => {
  try {
    const service = await requireServiceToken(request);
    const body = await jsonBody(request);
    return ok(await patchProxySettings(body, haproxyActor(serviceActor(service), request)));
  } catch (err) {
    return handleError(err);
  }
});
