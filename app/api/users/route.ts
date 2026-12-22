import { requireCsrf, requireSession } from '@/lib/session';
import { listUsers, createUser } from '@/lib/auth/users';
import { logAudit, getClientIP } from '@/lib/audit';
import { isUserRole } from '@/lib/auth/roles';
import { ok, handleError, jsonBody, ApiError } from '@/lib/api';
import { msg } from '@/lib/i18n';

export async function GET() {
  try {
    await requireSession();
    return ok(await listUsers());
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const session = await requireSession();

    const { name, email, password, role } = await jsonBody<{
      name?: unknown;
      email?: unknown;
      password?: unknown;
      role?: unknown;
    }>(request);
    if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
      throw new ApiError(msg('Name, E-Mail und Passwort sind erforderlich.'));
    }

    if (role !== undefined && !isUserRole(role)) throw new ApiError(msg('Diese Art von Konto gibt es nicht.'));
    const user = await createUser({ name, email, password, role });

    await logAudit({
      userId: session.userId,
      userEmail: session.email,
      action: 'user_created',
      resource: 'user',
      resourceId: user.$id,
      details: `${user.name} <${user.email}>${user.role === 'website' ? ', nur für Websites' : ''}`,
      ip: getClientIP(request),
    });

    return ok(user);
  } catch (err) {
    return handleError(err);
  }
}
