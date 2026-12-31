import { handleError, jsonBody, ok } from '@/lib/api';
import { serviceActor } from '@/lib/audit';
import { haproxyActor } from '@/lib/haproxy/internal';
import { idempotent } from '@/lib/idempotency';
import { createPortal, portalOverview, removePortal, updatePortal } from '@/lib/portal/actions';
import { requireServiceToken } from '@/lib/service-auth';

/** Das Captive Portal über die API, siehe docs/reverse-proxy-api.md. */

export async function GET(request: Request) {
  try {
    await requireServiceToken(request);
    return ok(await portalOverview());
  } catch (err) {
    return handleError(err);
  }
}

const actorOf = async (request: Request) => haproxyActor(serviceActor(await requireServiceToken(request)), request);

export const POST = idempotent(async (request: Request) => {
  try {
    const actor = await actorOf(request);
    return ok(await createPortal(await jsonBody(request), actor));
  } catch (err) {
    return handleError(err);
  }
});

export const PATCH = idempotent(async (request: Request) => {
  try {
    const actor = await actorOf(request);
    return ok(await updatePortal(await jsonBody(request), actor));
  } catch (err) {
    return handleError(err);
  }
});

export const DELETE = idempotent(async (request: Request) => {
  try {
    return ok(await removePortal(await actorOf(request)));
  } catch (err) {
    return handleError(err);
  }
});
