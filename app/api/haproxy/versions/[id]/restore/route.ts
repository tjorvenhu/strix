import { onlyOnce } from '@/lib/answers';
import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { startConfigRestore } from '@/lib/haproxy/config-versions';

type Params = { params: Promise<{ id: string }> };

/**
 * Eine Fassung zurückholen. Antwortet mit der Lauf-ID wie jeder Vorgang am
 * Reverse-Proxy. Das Audit schreibt der Lauf (`startHaproxyRun`).
 */
export const POST = onlyOnce(async (request: Request, { params }: Params) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { id } = await params;
    return ok(await startConfigRestore(id, { userId: session.userId, email: session.email, ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
});
