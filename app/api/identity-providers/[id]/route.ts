import { ok, handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { changeProvider, removeProvider } from '@/lib/auth/oidc/providers';
import { requireCsrf, requireSession } from '@/lib/session';

type Context = { params: Promise<{ id: string }> };

/** Teil-Patch: was fehlt, bleibt. Ein leeres Client-Secret behält das gespeicherte. */
export async function PATCH(request: Request, { params }: Context) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    await changeProvider((await params).id, await jsonBody(request), session, { userId: session.userId, userEmail: session.email, ip: getClientIP(request) });
    return ok();
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    await removeProvider((await params).id, { userId: session.userId, userEmail: session.email, ip: getClientIP(request) });
    return ok();
  } catch (err) {
    return handleError(err);
  }
}
