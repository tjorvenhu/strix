import { onlyOnce } from '@/lib/answers';
import { getClientIP } from '@/lib/audit';
import { handleError, ok } from '@/lib/api';
import { extendPortal, portalNames } from '@/lib/portal/actions';
import { requireCsrf, requireSession } from '@/lib/session';

/** Die Namen der Portalseite für IPv4 und IPv6. Eine eigene Route, weil sie im DNS nachsieht. */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await portalNames());
  } catch (err) {
    return handleError(err);
  }
}

export const POST = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const { userId, email } = await requireSession(request);
    return ok(await extendPortal({ userId, email, ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
});
