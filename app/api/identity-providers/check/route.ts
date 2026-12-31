import { ok, handleError, jsonBody } from '@/lib/api';
import { checkProvider } from '@/lib/auth/oidc/providers';
import { getT } from '@/lib/i18n/server';
import { requireCsrf, requireSession } from '@/lib/session';

/** Der Verbindungstest, auch für Eingaben, die noch niemand gespeichert hat. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { problem, ...result } = await checkProvider(await jsonBody(request), session.userId);
    const { t } = await getT();
    return ok({ ...result, problem: problem && t(problem) });
  } catch (err) {
    return handleError(err);
  }
}
