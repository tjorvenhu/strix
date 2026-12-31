import { ok, handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { changeGroup, removeGroup } from '@/lib/auth/group-actions';
import { requireCsrf, requireSession } from '@/lib/session';

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    await changeGroup((await params).id, await jsonBody(request), session, { userId: session.userId, userEmail: session.email, ip: getClientIP(request) });
    return ok();
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    await removeGroup((await params).id, { userId: session.userId, userEmail: session.email, ip: getClientIP(request) });
    return ok();
  } catch (err) {
    return handleError(err);
  }
}
