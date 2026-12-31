import { ok, handleError, jsonBody } from '@/lib/api';
import { getClientIP } from '@/lib/audit';
import { requireOwnPassword } from '@/lib/auth/own-password';
import { returnUrl } from '@/lib/auth/oidc/address';
import { createProvider, providerViews } from '@/lib/auth/oidc/providers';
import { requireCsrf, requireSession } from '@/lib/session';
import { getSettings } from '@/lib/settings';

/** Die Anbieter für die Anmeldung und die Adresse, die bei jedem von ihnen einzutragen ist. */
export async function GET(request: Request) {
  try {
    await requireSession(request);
    const [providers, settings] = await Promise.all([providerViews(), getSettings()]);
    return ok({ providers, returnUrl: returnUrl(settings, settings.oidcReturnHost), returnHost: settings.oidcReturnHost, publicUrl: settings.publicUrl });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const actor = { userId: session.userId, userEmail: session.email, ip: getClientIP(request) };
    const body = await jsonBody(request);
    await requireOwnPassword(session, body.ownPassword);
    return ok({ id: await createProvider(body, actor) });
  } catch (err) {
    return handleError(err);
  }
}
