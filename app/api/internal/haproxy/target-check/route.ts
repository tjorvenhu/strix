import { requireServiceToken } from '@/lib/service-auth';
import { ok, handleError } from '@/lib/api';
import { checkTarget } from '@/lib/haproxy/target-help';

/** Ob unter `?target=host:port` etwas antwortet, wie beim Anlegen eines Ziels. Ohne Audit, wie jede lesende Route. */
export async function GET(request: Request) {
  try {
    await requireServiceToken(request);
    return ok(await checkTarget(new URL(request.url).searchParams.get('target')));
  } catch (err) {
    return handleError(err);
  }
}
