import { idempotent } from '@/lib/idempotency';
import { requireServiceToken } from '@/lib/service-auth';
import { ok, handleError, optionalJsonBody } from '@/lib/api';
import { serviceActor } from '@/lib/audit';
import { haproxyActor } from '@/lib/haproxy/internal';
import { startConfigRestore } from '@/lib/haproxy/config-versions';

interface Params {
  params: Promise<{ id: string }>;
}

/** Eine Fassung zurückholen → `{ runId }`. Derselbe Lauf wie aus der Oberfläche, unter dem Namen des Keys. */
export const POST = idempotent(async (request: Request, { params }: Params) => {
  try {
    const service = await requireServiceToken(request);
    const { id } = await params;
    const { confirmProxyProtocol } = await optionalJsonBody(request);
    return ok(await startConfigRestore(id, haproxyActor(serviceActor(service), request), confirmProxyProtocol === true));
  } catch (err) {
    return handleError(err);
  }
});
