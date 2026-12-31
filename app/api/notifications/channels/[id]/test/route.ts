import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { testChannel } from '@/lib/notifications/channels';

/** Eine Testnachricht über den gespeicherten Zugang. Begrenzung und Protokoll: `testChannel`. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { id } = await params;
    return ok(await testChannel(id, { userId: session.userId, userEmail: session.email, ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
}
