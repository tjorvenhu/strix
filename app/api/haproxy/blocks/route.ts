import { onlyOnce } from '@/lib/answers';
import { requireCsrf, requireSession } from '@/lib/session';
import { getClientIP } from '@/lib/audit';
import { ApiError, handleError, jsonBody, ok } from '@/lib/api';
import { msg } from '@/lib/i18n';
import { patchProxySettings } from '@/lib/haproxy/api-actions';

/**
 * Eine Adresse oder ein Land sperren oder wieder freigeben, ohne die übrige Liste zu
 * kennen. Dieselben Prüfungen wie unter „Zugriff“: niemand sperrt sich damit selbst aus.
 */
export const POST = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { ip, country, blocked } = await jsonBody<{ ip?: unknown; country?: unknown; blocked?: unknown }>(request);
    const verb = blocked === false ? 'remove' : 'add';
    const patch =
      typeof ip === 'string' && ip
        ? { [`${verb}BlockedIps`]: [ip] }
        : typeof country === 'string' && country
          ? { [`${verb}BlockedCountries`]: [country] }
          : null;
    if (!patch) throw new ApiError(msg('Es fehlt, was gesperrt werden soll.'));
    return ok(await patchProxySettings(patch, { userId: session.userId, email: session.email, ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
});
