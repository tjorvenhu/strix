import { requireCsrf, requireSession } from '@/lib/session';
import { getUser, deleteUser, setPassword, setRole } from '@/lib/auth/users';
import { requireOwnPassword } from '@/lib/auth/own-password';
import { isUserRole, ROLE_LABELS } from '@/lib/access';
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
 * (`ownPassword`). Rechte wegnehmen geht ohne.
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

    const unchanged = user.role === 'all' && !password && !(user.blocked && blocked === false);
    if ((role ?? user.role) === 'all' && !(blocked ?? user.blocked) && !unchanged) await requireOwnPassword(session, ownPassword);

    const changes: string[] = [];
    if (password) {
      await setPassword(id, session.userId, password);
      changes.push('neues Passwort');
    }
    const next = { role: role ?? user.role, blocked: blocked ?? user.blocked };
    if (next.role !== user.role || next.blocked !== user.blocked) {
      await setRole(id, session.userId, next);
      if (next.role !== user.role) changes.push(`${ROLE_LABELS[user.role]} → ${ROLE_LABELS[next.role]}`);
      if (next.blocked !== user.blocked) changes.push(next.blocked ? 'gesperrt' : 'entsperrt');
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
