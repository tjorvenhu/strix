import { requireCsrf, requireSession } from '@/lib/session';
import { getUser, deleteUser, setPassword, setRole } from '@/lib/auth/users';
import { requireOwnPassword } from '@/lib/auth/own-password';
import { isUserRole, opensEverything, ROLE_LABELS } from '@/lib/access';
import { validatePassword } from '@/lib/validation';
import { logAudit, getClientIP } from '@/lib/audit';
import { ok, handleError, jsonBody, ApiError } from '@/lib/api';
import { msg } from '@/lib/i18n';

async function findAccount(id: string) {
  const user = await getUser(id);
  if (!user) throw new ApiError(msg('Dieses Konto gibt es nicht.'), 404);
  return user;
}

/**
 * Rolle des Kontos und ein neues Passwort. Was fehlt, bleibt.
 *
 * Hätte danach jemand einen neuen Zugang mit allen Rechten, verlangt es das eigene Passwort
 * (`ownPassword`, `opensEverything`). Rechte wegnehmen geht ohne.
 *
 * Erst die Rolle, dann das Passwort: lässt sich die Rolle nicht nehmen, hätte das Konto sonst alles
 * und ein Passwort, das jemand anderes gewählt hat.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { id } = await params;

    const user = await findAccount(id);
    const { role, blocked, password, ownPassword } = await jsonBody<{ role?: unknown; blocked?: unknown; password?: unknown; ownPassword?: unknown }>(request);
    if (role !== undefined && !isUserRole(role)) throw new ApiError(msg('Diese Rolle gibt es nicht.'));
    if (blocked !== undefined && typeof blocked !== 'boolean') throw new ApiError(msg('Gesperrt ist ein Konto oder nicht.'));
    if (password !== undefined && typeof password !== 'string') throw new ApiError(msg('Das Passwort fehlt.'));

    const passwordError = password ? validatePassword(password) : null;
    if (passwordError) throw new ApiError(passwordError);

    const change = {
      ...(role !== undefined && role !== user.role ? { role } : {}),
      ...(blocked !== undefined && blocked !== user.blocked ? { blocked } : {}),
    };
    if (opensEverything(user, { ...change, password: Boolean(password) })) await requireOwnPassword(session, ownPassword);

    const changes: string[] = [];
    if (Object.keys(change).length > 0) {
      await setRole(id, session.userId, change);
      if (change.role) changes.push(`${ROLE_LABELS[user.role]} → ${ROLE_LABELS[change.role]}`);
      if (change.blocked !== undefined) changes.push(change.blocked ? 'gesperrt' : 'entsperrt');
    }
    if (password) {
      await setPassword(id, session.userId, password);
      changes.push('neues Passwort');
    }

    if (changes.length > 0) {
      await logAudit({
        userId: session.userId,
        userEmail: session.email,
        action: 'user_updated',
        resource: 'user',
        resourceId: id,
        details: `${user.name} <${user.email}>: ${changes.join(', ')}`,
        ip: getClientIP(request),
      });
    }

    return ok(await getUser(id));
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const session = await requireSession(request);
    const { id } = await params;

    const user = await findAccount(id);

    // Nimmt Sitzungen, Passkeys und den zweiten Faktor des Kontos mit.
    await deleteUser(id, session.userId);

    await logAudit({
      userId: session.userId,
      userEmail: session.email,
      action: 'user_deleted',
      resource: 'user',
      resourceId: id,
      details: `${user.name} <${user.email}>`,
      ip: getClientIP(request),
    });

    return ok();
  } catch (err) {
    return handleError(err);
  }
}
