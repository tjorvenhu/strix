import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { changeChannel, removeChannel } from '@/lib/notifications/channels';

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * Teil-Patch: `name`, `enabled`, `events`, `access`. Die Art steht fest, und
 * ein leeres Feld in `access` behält den gespeicherten Wert.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { id } = await params;
    const body = await jsonBody(request);
    return ok(await changeChannel(id, body, { userId: session.userId, userEmail: session.email, ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { id } = await params;
    return ok(await removeChannel(id, { userId: session.userId, userEmail: session.email, ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
}
