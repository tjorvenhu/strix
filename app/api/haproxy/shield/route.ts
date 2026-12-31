import { onlyOnce } from '@/lib/answers';
import { requireCsrf, requireSession } from '@/lib/session';
import { getClientIP } from '@/lib/audit';
import { handleError, jsonBody, ok } from '@/lib/api';
import { patchProxySettings } from '@/lib/haproxy/api-actions';
import { readShield } from '@/lib/haproxy/shield-actions';

/** Die Schutzregeln, wie sie in `haproxy.cfg` stehen, dazu wer gerade gesperrt ist. */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await readShield());
  } catch (err) {
    return handleError(err);
  }
}

/** Ändert nur die Schutzregeln. Geschrieben wird als Vorgang, die Antwort nennt seine Kennung. */
export const PATCH = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const body = await jsonBody<{ shield?: unknown }>(request);
    return ok(
      await patchProxySettings(
        { shield: body.shield ?? {} },
        { userId: session.userId, email: session.email, ip: getClientIP(request) }
      )
    );
  } catch (err) {
    return handleError(err);
  }
});
