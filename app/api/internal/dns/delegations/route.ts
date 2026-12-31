import { requireServiceToken } from '@/lib/service-auth';
import { getClientIP, serviceActor } from '@/lib/audit';
import { ok, handleError, jsonBody } from '@/lib/api';
import { idempotent } from '@/lib/idempotency';
import { getLocale } from '@/lib/i18n/server';
import { createDelegation, listDelegations, type DelegationInput } from '@/lib/dns/delegation-actions';

/** Die Domains, deren Prüfung über einen CNAME läuft, je mit dem Eintrag und ob er gerade steht. */
export async function GET(request: Request) {
  try {
    await requireServiceToken(request);
    return ok(await listDelegations(await getLocale()));
  } catch (err) {
    return handleError(err);
  }
}

/** `{ "domain": "example.org", "zone": "…" }` oder `{ "domain": "example.org", "server": "https://…" }`. */
export const POST = idempotent(async (request: Request) => {
  try {
    const service = await requireServiceToken(request);
    const body = await jsonBody<DelegationInput>(request);
    return ok(await createDelegation(body, { ...serviceActor(service), ip: getClientIP(request) }, await getLocale()));
  } catch (err) {
    return handleError(err);
  }
});
