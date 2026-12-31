import { requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { getConfigVersionDiff, restoreWarning } from '@/lib/haproxy/config-versions';

type Params = { params: Promise<{ id: string }> };

/** Eine Fassung, ihr Unterschied zu heute (Hashes und Schlüssel sind ausgeblendet) und was vor dem Zurückholen zu fragen ist. */
export async function GET(request: Request, { params }: Params) {
  try {
    await requireSession(request);
    const { id } = await params;
    return ok({ ...(await getConfigVersionDiff(id)), warning: await restoreWarning(id, getClientIP(request)) });
  } catch (err) {
    return handleError(err);
  }
}
