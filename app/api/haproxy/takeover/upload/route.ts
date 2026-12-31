import { onlyOnce } from '@/lib/answers';
import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { getT } from '@/lib/i18n/server';
import { getClientIP } from '@/lib/audit';
import { stageTakeover, takeoverOverview } from '@/lib/takeover';

export const dynamic = 'force-dynamic';

/**
 * Das Archiv vom alten Server hochladen und auswerten. Die Datei steht roh im Rumpf, ihr Name in
 * `?name=`. Eingesetzt wird dabei nichts.
 */
export const POST = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const name = new URL(request.url).searchParams.get('name');
    await stageTakeover(request.body, name, { userId: session.userId, email: session.email, ip: getClientIP(request) });
    const { t } = await getT();
    return ok(await takeoverOverview(t));
  } catch (err) {
    return handleError(err);
  }
});
