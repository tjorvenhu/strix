import { ok, handleError, ApiError } from '@/lib/api';
import { LoginRefused } from '@/lib/auth/oidc/accounts';
import { beginSurfaceLogin } from '@/lib/auth/oidc/surface';
import { msg } from '@/lib/i18n';
import { requireCsrf, requireSession } from '@/lib/session';

/** Eine Probe-Anmeldung beginnen: ändert nichts, zeigt danach, was der Anbieter schickt. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const begun = await beginSurfaceLogin(request, {
      provider: (await params).id,
      purpose: 'trial',
      target: '/users?bereich=anbieter',
      userId: session.userId,
    }).catch((err: unknown) => {
      throw err instanceof LoginRefused ? new ApiError(msg('Die Probe ließ sich nicht beginnen: {reason}', { reason: err.detail })) : err;
    });
    if ('elsewhere' in begun) {
      throw new ApiError(msg('Die Probe geht nur unter der Adresse von Strix: {url}', { url: begun.elsewhere }), 409);
    }
    const response = ok({ location: begun.location });
    response.headers.append('Set-Cookie', begun.cookie);
    return response;
  } catch (err) {
    return handleError(err);
  }
}
