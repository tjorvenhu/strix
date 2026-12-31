import { requireServiceToken } from '@/lib/service-auth';
import { getClientIP, serviceActor } from '@/lib/audit';
import { ok, handleError } from '@/lib/api';
import { idempotent } from '@/lib/idempotency';
import { getLocale } from '@/lib/i18n/server';
import { removeDelegation, viewDelegationById } from '@/lib/dns/delegation-actions';

interface Params {
  params: Promise<{ id: string }>;
}

/** Ob der CNAME steht, und was sonst fehlt. Fragt das DNS. */
export async function GET(request: Request, { params }: Params) {
  try {
    await requireServiceToken(request);
    return ok(await viewDelegationById((await params).id, await getLocale()));
  } catch (err) {
    return handleError(err);
  }
}

export const DELETE = idempotent(async (request: Request, { params }: Params) => {
  try {
    const service = await requireServiceToken(request);
    return ok(await removeDelegation((await params).id, { ...serviceActor(service), ip: getClientIP(request) }));
  } catch (err) {
    return handleError(err);
  }
});
