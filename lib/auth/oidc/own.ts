/** Die Verbindungen des eigenen Kontos zu Anbietern, wie sie unter „Konto“ stehen. */

import { ApiError } from '../../api';
import { logAudit } from '../../audit';
import { deleteDocument, findDocument, listAll, Query } from '../../db';
import { msg } from '../../i18n/translate';
import { assertDataWritable } from '../../sync/role';
import { COLLECTIONS, type UserIdentity } from '../../types';
import { sessionsChanged } from '../session-cache';
import { endSessionsOf, hasPassword } from '../users';
import { loginProviders } from '../groups';
import type { Actor } from './providers';

export interface OwnIdentity {
  provider: string;
  name: string;
  /** `null`: noch nicht verbunden. */
  id: string | null;
  email: string | null;
  lastLoginAt: string | null;
}

/** Jeder eingeschaltete Anbieter, verbunden oder nicht. */
export async function ownIdentities(userId: string): Promise<OwnIdentity[]> {
  const [providers, rows] = await Promise.all([loginProviders(), listAll<UserIdentity>(COLLECTIONS.USER_IDENTITIES, [Query.equal('userId', userId)])]);
  return providers.map(({ id, name }) => {
    const row = rows.find((entry) => entry.provider === id);
    return { provider: id, name, id: row?.$id ?? null, email: row?.email ?? null, lastLoginAt: row?.lastLoginAt ?? null };
  });
}

export async function unlinkIdentity(id: string, actor: Actor): Promise<void> {
  await assertDataWritable('accounts');
  const row = await findDocument<UserIdentity>(COLLECTIONS.USER_IDENTITIES, id);
  if (!row || row.userId !== actor.userId) throw new ApiError(msg('Diese Verbindung gibt es nicht mehr.'), 404);
  if (!(await hasPassword(actor.userId))) {
    throw new ApiError(msg('Ihr Konto hat kein Passwort. Ohne diese Verbindung kämen Sie nicht mehr herein.'), 409);
  }
  await deleteDocument(COLLECTIONS.USER_IDENTITIES, id);
  await endSessionsOf(actor.userId, row.provider);
  sessionsChanged();
  await logAudit({ ...actor, action: 'identity_unlinked', resource: 'user', resourceId: actor.userId, details: `${actor.userEmail}: ${row.email}` });
}
