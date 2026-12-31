import { onlyOnce } from '@/lib/answers';
import { requireSession, requireCsrf } from '@/lib/session';
import { ok, handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { deleteServiceRun, updateServiceRun } from '@/lib/haproxy/api-actions';

interface Params {
  params: Promise<{ id: string }>;
}

interface DeleteBody {
  serverId?: string;
  /**
   * Ob die DNS-Einträge dieser Domains mitgehen. Der Dialog fragt das und setzt
   * den Schalter vorbelegt auf an, bietet ihn aber nur an, wenn es überhaupt
   * einen eigenen Eintrag gibt.
   *
   * Fehlt das Feld, wird nichts entfernt. Ein Löschvorgang, der bei einem
   * Aufrufer ohne diese Angabe stillschweigend auch DNS anfasst, wäre genau die
   * Nebenwirkung, die man einem Werkzeug später nicht mehr ansieht.
   */
  removeDns?: boolean;
}

/**
 * Ein Ziel ändern.
 *
 * Kein PUT: der Rumpf beschreibt den Dienst vollständig, aber die `id` im Pfad
 * ist der ALTE Name — beim Umbenennen zeigen Pfad und Rumpf auf verschiedene
 * Dinge, und genau das kann PUT nicht bedeuten.
 *
 * Ausgeführt wird es als EIN Schreibvorgang: neue Konfiguration bauen, prüfen,
 * einsetzen, einmal reloaden. Löschen und neu anlegen wären zwei Reloads mit
 * einer Lücke dazwischen, in der die Domain nicht erreichbar ist.
 *
 * Wie beim Anlegen antwortet die Route mit der Lauf-ID und nicht mit dem
 * Ergebnis: der Vorgang läuft abgekoppelt weiter (lib/haproxy/runner.ts).
 */
export const PATCH = onlyOnce(async (request: Request, { params }: Params) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { id } = await params;
    const ip = getClientIP(request);
    const { runId } = await updateServiceRun(
      id,
      await jsonBody(request),
      { userId: session.userId, email: session.email, ip, access: session.access },
      { clientIp: ip }
    );
    return ok({ runId });
  } catch (err) {
    return handleError(err);
  }
});

/**
 * Ein Ziel entfernen.
 *
 * Die `id` im Pfad ist der Backend-Name aus der Konfiguration und keine
 * Dokument-ID — es gibt kein Dokument. `serverId` im Rumpf ist freiwillig: ohne
 * sie gilt dieser Server.
 *
 * Der Rumpf geht per DELETE mit Body statt als Query-Parameter.
 */
export const DELETE = onlyOnce(async (request: Request, { params }: Params) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { id } = await params;
    const body = await jsonBody<DeleteBody>(request).catch(() => ({}) as DeleteBody);
    const actor = { userId: session.userId, email: session.email, ip: getClientIP(request) };
    const { runId } = await deleteServiceRun(id, { serverId: body.serverId, removeDns: body.removeDns === true }, actor);
    return ok({ runId });
  } catch (err) {
    return handleError(err);
  }
});
