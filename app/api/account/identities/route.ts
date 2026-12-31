import { ok, handleError, jsonBody, ApiError } from '@/lib/api';
import { LoginRefused } from '@/lib/auth/oidc/accounts';
import { beginSurfaceLogin } from '@/lib/auth/oidc/surface';
import { requireOwnPassword } from '@/lib/auth/own-password';
import { msg } from '@/lib/i18n';
import { requireCsrf, requireSession } from '@/lib/session';
import { assertDataWritable } from '@/lib/sync/role';

/** Das eigene Konto mit einem Anbieter verbinden: danach geht die Anmeldung auch darüber, also mit Passwort. */
export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    await assertDataWritable('accounts');
    const { provider, ownPassword } = await jsonBody<{ provider?: unknown; ownPassword?: unknown }>(request);
    await requireOwnPassword(session, ownPassword);
    const begun = await beginSurfaceLogin(request, {
      provider: String(provider ?? ''),
      purpose: 'link',
      target: '/konto?bereich=anbieter',
      userId: session.userId,
    }).catch((err: unknown) => {
      throw err instanceof LoginRefused ? new ApiError(msg('Die Verbindung ließ sich nicht beginnen: {reason}', { reason: err.detail })) : err;
    });
    if ('elsewhere' in begun) throw new ApiError(msg('Verbinden geht nur unter der Adresse von Strix: {url}', { url: begun.elsewhere }), 409);
    const response = ok({ location: begun.location });
    response.headers.append('Set-Cookie', begun.cookie);
    return response;
  } catch (err) {
    return handleError(err);
  }
}
