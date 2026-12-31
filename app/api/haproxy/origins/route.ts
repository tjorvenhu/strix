import { getClientIP } from '@/lib/audit';
import { requireSession } from '@/lib/session';
import { handleError, ok } from '@/lib/api';
import { originOf, readOrigins } from '@/lib/haproxy/origins-read';

/** Woher die Besucher der letzten 24 Stunden kamen, und woher der, der fragt. */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    const [view, you] = await Promise.all([readOrigins(), originOf(getClientIP(request))]);
    return ok({ ...view, you });
  } catch (err) {
    return handleError(err);
  }
}
