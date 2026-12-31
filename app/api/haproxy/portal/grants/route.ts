import { onlyOnce } from '@/lib/answers';
import { getClientIP } from '@/lib/audit';
import { handleError, jsonBody, ok } from '@/lib/api';
import { removeGrants } from '@/lib/portal/actions';
import { requireCsrf, requireSession } from '@/lib/session';

/** Eine Freischaltung entfernen, ohne `id` alle. */
export const DELETE = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const { userId, email } = await requireSession(request);
    const { id } = await jsonBody<{ id?: string }>(request);
    return ok(await removeGrants(id ?? null, { userId, email, ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
});
