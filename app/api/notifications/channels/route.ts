import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { channelViews, createChannel } from '@/lib/notifications/channels';

/** Die Kanäle neben der Mail, mit ihrem letzten Zustand. Vom Zugang nur, ob er lesbar ist. */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await channelViews());
  } catch (err) {
    return handleError(err);
  }
}

/**
 * Einen Kanal anlegen: `kind`, `name`, `events`, `access` (die Felder der Art).
 * Prüfung und Protokoll: `createChannel`. Nur mit Sitzung, nicht über API-Key.
 */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const body = await jsonBody(request);
    return ok(await createChannel(body, { userId: session.userId, userEmail: session.email, ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
}
