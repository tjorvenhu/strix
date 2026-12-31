import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { getLocale } from '@/lib/i18n/server';
import { createDelegation, listDelegations, type DelegationInput } from '@/lib/dns/delegation-actions';

/**
 * Die Domains, die über einen CNAME geprüft werden, und ob ihr Eintrag gerade steht. Gefragt wird
 * das DNS bei jedem Aufruf: ein gespeicherter Stand wäre genau dann falsch, wenn jemand den
 * Eintrag beim Anbieter gelöscht hat.
 */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await listDelegations(await getLocale()));
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const body = await jsonBody<DelegationInput>(request);
    const actor = { userId: session.userId, userEmail: session.email, ip: getClientIP(request) };
    return ok(await createDelegation(body, actor, await getLocale()));
  } catch (err) {
    return handleError(err);
  }
}
