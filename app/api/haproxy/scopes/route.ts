import { onlyOnce } from '@/lib/answers';
import { requireSession, requireCsrf } from '@/lib/session';
import { ok, handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { changeScope } from '@/lib/haproxy/api-actions';
import type { HaproxyActor } from '@/lib/haproxy/runner';

/**
 * Die Gruppen des Reverse-Proxys: anlegen und entfernen.
 *
 * Eine Gruppe ist ein Marker-Paar in `haproxy.cfg`, also je ein Lauf. Die
 * Antwort trägt `runs` trotzdem als Liste: so liest sie die Seite.
 */
async function change(request: Request, action: 'scope-add' | 'scope-remove', actor: HaproxyActor): Promise<Response> {
  const body = await jsonBody<{ name?: string }>(request);
  const { runs } = await changeScope(body.name, action, actor);
  return ok({ runs: runs.map(({ runId, serverName }) => ({ runId, serverName })) });
}

export const POST = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    return await change(request, 'scope-add', { userId: session.userId, email: session.email, ip: getClientIP(request) });
  } catch (err) {
    return handleError(err);
  }
});

export const DELETE = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    return await change(request, 'scope-remove', { userId: session.userId, email: session.email, ip: getClientIP(request) });
  } catch (err) {
    return handleError(err);
  }
});
