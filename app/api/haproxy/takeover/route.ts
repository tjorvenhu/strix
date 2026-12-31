import { onlyOnce } from '@/lib/answers';
import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError, jsonBody } from '@/lib/api';
import { getT } from '@/lib/i18n/server';
import { getClientIP } from '@/lib/audit';
import { discardStagedTakeover, startTakeover, takeoverOverview } from '@/lib/takeover';

export const dynamic = 'force-dynamic';

/** Die Vorschau zum bereitliegenden Archiv, gemessen an dem, was jetzt hier steht. */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    const { t } = await getT();
    return ok(await takeoverOverview(t));
  } catch (err) {
    return handleError(err);
  }
}

/** Übernehmen. `fingerprint` ist der Stand der Vorschau: hat er sich geändert, wird nichts eingesetzt. */
export const POST = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const body = await jsonBody<{ id?: unknown; fingerprint?: unknown; trial?: unknown }>(request);
    return ok(await startTakeover(body, { userId: session.userId, email: session.email, ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
});

export const DELETE = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    await requireSession(request);
    discardStagedTakeover();
    return ok();
  } catch (err) {
    return handleError(err);
  }
});
