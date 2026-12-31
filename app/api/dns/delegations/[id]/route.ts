import { requireCsrf, requireSession } from '@/lib/session';
import { ok, handleError } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { getLocale } from '@/lib/i18n/server';
import { removeDelegation, viewDelegationById } from '@/lib/dns/delegation-actions';

interface Params {
  params: Promise<{ id: string }>;
}

/** Hinter dem Knopf „Prüfen“: ob der Eintrag steht, und was sonst fehlt. */
export async function GET(request: Request, { params }: Params) {
  try {
    await requireSession(request);
    return ok(await viewDelegationById((await params).id, await getLocale()));
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const actor = { userId: session.userId, userEmail: session.email, ip: getClientIP(request) };
    return ok(await removeDelegation((await params).id, actor));
  } catch (err) {
    return handleError(err);
  }
}
