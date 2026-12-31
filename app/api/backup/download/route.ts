import { requireCsrf, requireSession } from '@/lib/session';
import { requireOwnPassword } from '@/lib/auth/own-password';
import { handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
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
    const session = await requireSession(request);

    const { name, password } = await jsonBody<{ name?: unknown; password?: unknown }>(request);
    await requireOwnPassword(session, password);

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
