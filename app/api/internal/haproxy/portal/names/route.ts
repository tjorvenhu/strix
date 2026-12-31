import { handleError, ok } from '@/lib/api';
import { serviceActor } from '@/lib/audit';
import { haproxyActor } from '@/lib/haproxy/internal';
import { idempotent } from '@/lib/idempotency';
import { extendPortal, portalNames } from '@/lib/portal/actions';
import { requireServiceToken } from '@/lib/service-auth';

/** Die Namen der Portalseite für IPv4 und IPv6: nachsehen und einrichten. */
export async function GET(request: Request) {
  try {
    await requireServiceToken(request);
    return ok(await portalNames());
  } catch (err) {
    return handleError(err);
  }
}

export const POST = idempotent(async (request: Request) => {
  try {
    const service = await requireServiceToken(request);
    return ok(await extendPortal(haproxyActor(serviceActor(service), request)));
  } catch (err) {
    return handleError(err);
  }
});
