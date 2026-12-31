import { requireCsrf, requireSession } from '@/lib/session';
import { requireOwnPassword } from '@/lib/auth/own-password';
import { handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { downloadStandalone } from '@/lib/backup/download';

export const dynamic = 'force-dynamic';

/** HAProxy als lauffähiger Ordner. Mit Passwort wie die Sicherung: es sind private Schlüssel darin. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);

    const { password } = await jsonBody<{ password?: unknown }>(request);
    await requireOwnPassword(session, password);

    const file = await downloadStandalone({ userId: session.userId, userEmail: session.email, ip: getClientIP(request) });
    return new Response(file.stream as unknown as ReadableStream, {
      headers: {
        'Content-Type': 'application/gzip',
        'Content-Length': String(file.size),
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleError(err);
  }
}
