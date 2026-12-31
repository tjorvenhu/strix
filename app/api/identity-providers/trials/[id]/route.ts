import { ok, handleError, ApiError } from '@/lib/api';
import { readTrial } from '@/lib/auth/oidc/trial';
import { msg } from '@/lib/i18n';
import { requireSession } from '@/lib/session';

/** Das Ergebnis einer Probe-Anmeldung, nur für den, der sie begonnen hat. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession(request);
    const result = readTrial((await params).id, session.userId);
    if (!result) throw new ApiError(msg('Das Ergebnis der Probe gibt es nicht mehr. Bitte noch einmal.'), 404);
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
