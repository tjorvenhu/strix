import { requireCsrf, requireSession, revokeOtherSessions } from '@/lib/session';
import { requireOwnPassword } from '@/lib/auth/own-password';
import { has2FAEnabled, remove2FA, clear2FACookie } from '@/lib/two-factor';
import { logAudit, getClientIP } from '@/lib/audit';
import { ok, handleError, jsonBody, ApiError } from '@/lib/api';
import { msg } from '@/lib/i18n';

/** Den zweiten Faktor abschalten. Verlangt das Passwort, damit eine offene Sitzung allein nicht reicht. */
export async function DELETE(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);

    const { password } = await jsonBody<{ password?: unknown }>(request);
    await requireOwnPassword(session, password);
    if (!(await has2FAEnabled(session.userId))) throw new ApiError(msg('Der zweite Faktor ist nicht eingerichtet.'));

    await remove2FA(session.userId);
    await clear2FACookie();
    // Eine Sitzung, die nach dem Passwort noch am Code hing, gälte ohne zweiten
    // Faktor sonst als angemeldet. Wie beim Einrichten: die anderen enden.
    await revokeOtherSessions();

    await logAudit({
      userId: session.userId,
      userEmail: session.email,
      action: '2fa_disabled',
      ip: getClientIP(request),
    });

    return ok();
  } catch (err) {
    return handleError(err);
  }
}
