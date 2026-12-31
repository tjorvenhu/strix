import { requireSession } from '@/lib/session';
import { listGroups } from '@/lib/auth/groups';
import { listSiteUsers } from '@/lib/auth/users';
import { ok, handleError } from '@/lib/api';

/**
 * Für wen sich eine Website freigeben lässt: Name und Adresse der Konten und die Namen der
 * Benutzergruppen, sonst nichts. Wer Ziele
 * verwaltet, braucht sie dafür. Alles Übrige über Konten steht unter `/api/users`.
 */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    const [users, groups] = await Promise.all([listSiteUsers(), listGroups()]);
    return ok({ users, groups: groups.map(({ $id, name }) => ({ id: $id, name })) });
  } catch (err) {
    return handleError(err);
  }
}
