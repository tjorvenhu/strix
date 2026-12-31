import { requireCsrf, requireSession } from '@/lib/session';
import { requireOwnPassword } from '@/lib/auth/own-password';
import { ok, handleError, jsonBody } from '@/lib/api';
import { logAudit, getClientIP } from '@/lib/audit';
import { beginRestore, prepareRestore } from '@/lib/backup/restore';

export const dynamic = 'force-dynamic';

/**
 * Das bereitgelegte Archiv zurückspielen.
 *
 * Verlangt das Passwort, wie das Abschalten des zweiten Faktors: das
 * Zurückspielen ersetzt Konten und Schlüssel, eine offene Sitzung allein soll
 * dafür nicht reichen. Und die Kennung des geprüften Archivs, damit genau das
 * zurückkommt, was die Seite gezeigt hat.
 */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);

    const { id, password } = await jsonBody<{ id?: unknown; password?: unknown }>(request);
    await requireOwnPassword(session, password);

    const prepared = await prepareRestore(id);
    const ip = getClientIP(request);
    const actor = { userId: session.userId, userEmail: session.email, ip };
    // Vor dem Start: so steht der Eintrag auch in der Sicherung von unmittelbar vorher.
    await logAudit({
      ...actor,
      action: 'backup_restore_started',
      resource: 'backup',
      details: `${prepared.staged.name} (${prepared.staged.source === 'upload' ? 'hochgeladen' : 'aus dem Ordner'})`,
    });
    const { runId } = beginRestore(prepared, actor);
    return ok({ runId });
  } catch (err) {
    return handleError(err);
  }
}
