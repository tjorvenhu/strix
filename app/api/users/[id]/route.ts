import { requireCsrf, requireSession } from '@/lib/session';
import { getUser, deleteUser, setPassword, setRole } from '@/lib/auth/users';
import { isUserRole } from '@/lib/auth/roles';
import { logAudit, getClientIP } from '@/lib/audit';
import { ok, handleError, jsonBody, ApiError } from '@/lib/api';
import { msg } from '@/lib/i18n';

/** Art des Kontos und ein neues Passwort. Was fehlt, bleibt. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const session = await requireSession();
    const { id } = await params;

    const user = await getUser(id);
    if (!user) throw new ApiError(msg('Dieses Konto gibt es nicht.'), 404);
    const { role, password } = await jsonBody<{ role?: unknown; password?: unknown }>(request);
    if (role !== undefined && !isUserRole(role)) throw new ApiError(msg('Diese Art von Konto gibt es nicht.'));
    if (password !== undefined && typeof password !== 'string') throw new ApiError(msg('Das Passwort fehlt.'));

    const changes: string[] = [];
    if (password) {
      await setPassword(id, session.userId, password);
      changes.push('neues Passwort');
    }
    if (role && role !== user.role) {
      await setRole(id, session.userId, role);
      changes.push(role === 'website' ? 'nur für Websites' : 'verwaltet Strix');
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
    const session = await requireSession();
    const { id } = await params;

    const user = await getUser(id);
    if (!user) throw new ApiError(msg('Dieses Konto gibt es nicht.'), 404);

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
