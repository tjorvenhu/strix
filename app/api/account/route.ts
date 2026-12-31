import { requireSession } from '@/lib/session';
import { ownIdentities } from '@/lib/auth/oidc/own';
import { getUser } from '@/lib/auth/users';
import { get2FAConfig, recoveryCodesLeft } from '@/lib/two-factor';
import { ok, handleError, ApiError } from '@/lib/api';
import { msg } from '@/lib/i18n';

export async function GET(request: Request) {
  try {
    const session = await requireSession(request);
    const [user, twoFactor, identities] = await Promise.all([getUser(session.userId), get2FAConfig(session.userId), ownIdentities(session.userId)]);
    if (!user) throw new ApiError(msg('Dieses Konto gibt es nicht mehr.'), 404);
    return ok({ ...user, identities, recoveryCodesLeft: recoveryCodesLeft(twoFactor) });
  } catch (err) {
    return handleError(err);
  }
}
