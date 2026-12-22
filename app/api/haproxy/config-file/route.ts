import { requireCsrf, requireSession } from '@/lib/session';
import { handleError } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { downloadConfig } from '@/lib/backup/download';

export const dynamic = 'force-dynamic';

/** `haproxy.cfg` als Datei. POST wie jeder Export: er steht im Protokoll. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession();
    const text = await downloadConfig({ userId: session.userId, userEmail: session.email, ip: getClientIP(request) });
    return new Response(text, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="haproxy.cfg"',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleError(err);
  }
}
