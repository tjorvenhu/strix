import { requireServiceToken } from '@/lib/service-auth';
import { ok, handleError } from '@/lib/api';
import { readOrigins } from '@/lib/haproxy/origins-read';

/** Woher die Besucher der letzten 24 Stunden kamen, wie unter „Besucher". Ohne Audit, wie jede lesende Route. */
export async function GET(request: Request) {
  try {
    await requireServiceToken(request);
    return ok(await readOrigins());
  } catch (err) {
    return handleError(err);
  }
}
