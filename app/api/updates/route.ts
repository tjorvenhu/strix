import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { checkUpdatesNow, updatesOverview } from '@/lib/updates/actions';

export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await updatesOverview());
  } catch (err) {
    return handleError(err);
  }
}

/** Jetzt prüfen. Fragt die Registry von Strix und Docker, geholt wird nichts. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    await requireSession(request);
    return ok(await checkUpdatesNow());
  } catch (err) {
    return handleError(err);
  }
}
