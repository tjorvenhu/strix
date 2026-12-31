import { onlyOnce } from '@/lib/answers';
import { requireSession, requireCsrf } from '@/lib/session';
import { ok, handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { deleteStreamRun, updateStreamRun } from '@/lib/haproxy/api-actions';

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * Eine TCP-Weiterleitung ändern.
 *
 * Kein PUT, aus demselben Grund wie bei einem Dienst: die `id` im Pfad ist der
 * ALTE Name, der Rumpf trägt schon den neuen — beim Umbenennen zeigen beide auf
 * verschiedene Dinge.
 *
 * Ausgeführt als EIN Schreibvorgang. Zwei Reloads hätten eine Lücke dazwischen,
 * und bei einer durchgereichten Datenbankverbindung heißt das abgebrochene
 * Sitzungen und nicht eine langsame Seite.
 */
export const PATCH = onlyOnce(async (request: Request, { params }: Params) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { id } = await params;
    const actor = { userId: session.userId, email: session.email, ip: getClientIP(request) };
    const { runId } = await updateStreamRun(id, await jsonBody(request), actor, true);
    return ok({ runId });
  } catch (err) {
    return handleError(err);
  }
});

/**
 * Eine TCP-Weiterleitung entfernen.
 *
 * Die `id` im Pfad ist der Name des `listen`-Abschnitts und keine Dokument-ID —
 * es gibt kein Dokument. `serverId` im Rumpf ist freiwillig: ohne sie gilt
 * dieser Server.
 */
export const DELETE = onlyOnce(async (request: Request, { params }: Params) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { id } = await params;
    const body = await jsonBody<{ serverId?: string }>(request).catch(
      () => ({}) as { serverId?: string }
    );
    const actor = { userId: session.userId, email: session.email, ip: getClientIP(request) };
    const { runId } = await deleteStreamRun(id, { serverId: body.serverId }, actor);
    return ok({ runId });
  } catch (err) {
    return handleError(err);
  }
});
