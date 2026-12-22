import { requireCsrf, requireSession } from '@/lib/session';
import { getClientIP } from '@/lib/audit';
import { handleError, ok } from '@/lib/api';
import { refreshShieldLists } from '@/lib/haproxy/shield-actions';

/** Die eingeschalteten Sperrlisten jetzt holen, statt auf den täglichen Lauf zu warten. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession();
    return ok(await refreshShieldLists({ userId: session.userId, email: session.email, ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
}
