import { requireCsrf, requireSession } from '@/lib/session';
import { verifyPassword } from '@/lib/auth/users';
import { handleError, jsonBody, ApiError } from '@/lib/api';
import { msg } from '@/lib/i18n';
import { getClientIP } from '@/lib/audit';
import { rateLimit } from '@/lib/rate-limit';
import { downloadBackup } from '@/lib/backup/download';

export const dynamic = 'force-dynamic';

/**
 * Eine Sicherung herunterladen: eine frische, oder mit `name` eine aus dem Ordner.
 *
 * Mit Passwort, wie das Zurückspielen: im Archiv liegen private Schlüssel und der Schlüssel
 * zu den verschlüsselten Einstellungen. Eine offene Sitzung allein soll dafür nicht reichen.
 */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession();

    const rl = rateLimit(`backup-download:${session.userId}`, 10, 15 * 60 * 1000);
    if (!rl.success) throw new ApiError(msg('Zu viele Versuche. Bitte warten Sie 15 Minuten.'), 429);

    const { name, password } = await jsonBody<{ name?: unknown; password?: unknown }>(request);
    if (typeof password !== 'string' || !password) throw new ApiError(msg('Das Passwort ist erforderlich.'));
    if (!(await verifyPassword(session.userId, password))) throw new ApiError(msg('Das Passwort stimmt nicht.'));

    const file = await downloadBackup(typeof name === 'string' ? name : null, {
      userId: session.userId,
      userEmail: session.email,
      ip: getClientIP(request),
    });
    return new Response(file.stream as unknown as ReadableStream, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(file.size),
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleError(err);
  }
}
