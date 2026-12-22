import { requireServiceToken } from '@/lib/service-auth';
import { ok, handleError } from '@/lib/api';
import { getConfigVersionDiff } from '@/lib/haproxy/config-versions';

interface Params {
  params: Promise<{ id: string }>;
}

/** Eine Fassung und ihr Unterschied zu heute. Hashes und Schlüssel sind ausgeblendet. */
export async function GET(request: Request, { params }: Params) {
  try {
    await requireServiceToken(request);
    const { id } = await params;
    return ok(await getConfigVersionDiff(id));
  } catch (err) {
    return handleError(err);
  }
}
