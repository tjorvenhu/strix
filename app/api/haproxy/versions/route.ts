import { requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { listConfigVersions } from '@/lib/haproxy/config-versions';

/** Die gespeicherten Fassungen von `haproxy.cfg`, die neueste zuerst, ohne ihren Text. */
export async function GET() {
  try {
    await requireSession();
    return ok(await listConfigVersions());
  } catch (err) {
    return handleError(err);
  }
}
