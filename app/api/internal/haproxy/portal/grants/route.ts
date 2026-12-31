import { handleError, jsonBody, ok } from '@/lib/api';
import { serviceActor } from '@/lib/audit';
import { haproxyActor } from '@/lib/haproxy/internal';
import { idempotent } from '@/lib/idempotency';
import { removeGrants } from '@/lib/portal/actions';
import { requireServiceToken } from '@/lib/service-auth';

/** Eine Freischaltung entfernen, ohne `id` alle. */
export const DELETE = idempotent(async (request: Request) => {
  try {
    const service = await requireServiceToken(request);
    const { id } = await jsonBody<{ id?: string }>(request);
    return ok(await removeGrants(id ?? null, haproxyActor(serviceActor(service), request)));
  } catch (err) {
    return handleError(err);
  }
});
