import { onlyOnce } from '@/lib/answers';
import { requireCsrf, requireSession } from '@/lib/session';
import { getClientIP } from '@/lib/audit';
import { ApiError, handleError, jsonBody, ok } from '@/lib/api';
import { msg } from '@/lib/i18n';
import { patchProxySettings } from '@/lib/haproxy/api-actions';

/** Einen Pfad oder eine Adresse von den Schutzregeln ausnehmen, zu dem dazu, was schon dasteht. */
export const POST = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { path, ip } = await jsonBody<{ path?: unknown; ip?: unknown }>(request);
    const one = (value: unknown) => (typeof value === 'string' && value.trim() ? [value.trim()] : []);
    const shield = { addFreePaths: one(path), addFreeIps: one(ip) };
    if (shield.addFreePaths.length + shield.addFreeIps.length === 0) throw new ApiError(msg('Es fehlt, was ausgenommen werden soll.'));
    return ok(await patchProxySettings({ shield }, { userId: session.userId, email: session.email, ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
});
