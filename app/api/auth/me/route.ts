import { getSession } from '@/lib/session';
import { getUserLocale } from '@/lib/auth/users';
import { ok, handleError, ApiError } from '@/lib/api';
import { msg } from '@/lib/i18n';
import { isReplica } from '@/lib/sync/role';
import { getSettings, publicOrigin } from '@/lib/settings';
import { enterpriseState } from '@/lib/enterprise';
import { visibleFeatures } from '@/lib/enterprise-features';

/**
 * Die Sitzung, in der Form, die `ToolShell` (`ui/tool/ToolShell.tsx`) liest: ohne
 * Sitzung 401, mit `twoFactorPending` zurück zur Anmeldung. `locale` ist die
 * Sprache am Konto, `AppShell` stellt die Oberfläche darauf um.
 */
export async function GET() {
  try {
    const session = await getSession();
    if (!session.userId) throw new ApiError(msg('Nicht authentifiziert'), 401);

    const [enterprise, settings] = await Promise.all([enterpriseState(), getSettings()]);
    return ok({
      userId: session.userId,
      email: session.email,
      name: session.name,
      twoFactorPending: !session.twoFactorVerified,
      twoFactorSetupRequired: false,
      csrfToken: session.csrfToken,
      locale: await getUserLocale(session.userId),
      // Erst nach dem zweiten Faktor: vorher ist die Oberfläche noch zu.
      publicOrigin: session.twoFactorVerified ? publicOrigin(settings) : null,
      features: {
        replica: await isReplica(),
        experimental: settings.experimental,
        ...visibleFeatures(enterprise),
      },
    });
  } catch (err) {
    return handleError(err);
  }
}
