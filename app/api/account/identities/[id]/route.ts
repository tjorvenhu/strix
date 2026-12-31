import { ok, handleError } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { unlinkIdentity } from '@/lib/auth/oidc/own';
import { requireCsrf, requireSession } from '@/lib/session';

/** Eine eigene Verbindung trennen. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    await unlinkIdentity((await params).id, { userId: session.userId, userEmail: session.email, ip: getClientIP(request) });
    return ok();
  } catch (err) {
    return handleError(err);
  }
}
