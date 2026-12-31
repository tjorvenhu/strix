import { onlyOnce } from '@/lib/answers';
import { requireCsrf, requireSession } from '@/lib/session';
import { getClientIP } from '@/lib/audit';
import { handleError, jsonBody, ok } from '@/lib/api';
import { releaseShieldHits } from '@/lib/haproxy/shield-actions';

/** Eine gesperrte Adresse freigeben, ohne `address` alle. */
export const DELETE = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const body = await jsonBody<{ address?: string }>(request);
    await releaseShieldHits(body.address ?? null, {
      userId: session.userId,
      email: session.email,
      ip: getClientIP(request),
    });
    return ok({ released: true });
  } catch (err) {
    return handleError(err);
  }
});
