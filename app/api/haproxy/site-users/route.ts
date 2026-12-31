import { requireSession } from '@/lib/session';
import { listSiteUsers } from '@/lib/auth/users';
import { ok, handleError } from '@/lib/api';

/**
 * Für wen sich eine Website freigeben lässt: Name und Adresse der Konten, sonst nichts. Wer Ziele
 * verwaltet, braucht sie dafür. Alles Übrige über Konten steht unter `/api/users`.
 */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await listSiteUsers());
  } catch (err) {
    return handleError(err);
  }
}
