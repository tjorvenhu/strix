import { requireServiceToken } from '@/lib/service-auth';
import { ok, handleError } from '@/lib/api';
import { listConfigVersions } from '@/lib/haproxy/config-versions';

/** Die gespeicherten Fassungen von `haproxy.cfg`, die neueste zuerst, ohne ihren Text. */
export async function GET(request: Request) {
  try {
    await requireServiceToken(request);
    return ok(await listConfigVersions());
  } catch (err) {
    return handleError(err);
  }
}
