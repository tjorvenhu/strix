import { onlyOnce } from '@/lib/answers';
import { getClientIP } from '@/lib/audit';
import { handleError, jsonBody, ok } from '@/lib/api';
import { createPortal, portalOverview, removePortal, updatePortal } from '@/lib/portal/actions';
import { requireCsrf, requireSession } from '@/lib/session';

/** Das Captive Portal: Stand, einrichten, ändern, entfernen (`lib/portal/actions.ts`). */

export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await portalOverview());
  } catch (err) {
    return handleError(err);
  }
}

const actorOf = (request: Request, { userId, email }: { userId: string; email: string }) => ({ userId, email, ip: getClientIP(request) });

export const POST = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const actor = actorOf(request, await requireSession(request));
    return ok(await createPortal(await jsonBody(request), actor));
  } catch (err) {
    return handleError(err);
  }
});

export const PATCH = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    const actor = actorOf(request, await requireSession(request));
    return ok(await updatePortal(await jsonBody(request), actor));
  } catch (err) {
    return handleError(err);
  }
});

export const DELETE = onlyOnce(async (request: Request) => {
  try {
    await requireCsrf(request);
    return ok(await removePortal(actorOf(request, await requireSession(request))));
  } catch (err) {
    return handleError(err);
  }
});
