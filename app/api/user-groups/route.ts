import { ok, handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { createGroup, groupViews } from '@/lib/auth/group-actions';
import { requireCsrf, requireSession } from '@/lib/session';

export async function GET(request: Request) {
  try {
    await requireSession(request);
    return ok(await groupViews());
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const actor = { userId: session.userId, userEmail: session.email, ip: getClientIP(request) };
    return ok({ id: await createGroup(await jsonBody(request), session, actor) });
  } catch (err) {
    return handleError(err);
  }
}
