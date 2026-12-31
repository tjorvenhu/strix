/**
 * Benutzergruppen anlegen, ändern, entfernen. Nur mit Sitzung, aus demselben Grund wie bei Konten:
 * eine Gruppe kann ihren Mitgliedern alles erlauben.
 */

import { ApiError } from '../api';
import { logAudit } from '../audit';
import { ROLE_LABELS } from '../access';
import { createDocument, deleteDocument, findDocument, updateDocument } from '../db';
import { msg } from '../i18n/translate';
import { assertDataWritable } from '../sync/role';
import { COLLECTIONS, type UserGroup } from '../types';
import { byUser, listGroups, listIdentities, listProviders } from './groups';
import { groupsOf, MAX_GROUPS, readGroup, validateGroup, widensToAll, type UserGroupData } from './oidc/rules';
import type { Actor } from './oidc/providers';
import { requireOwnPassword } from './own-password';
import { sessionsChanged } from './session-cache';
import { listSiteUsers } from './users';

export interface GroupView extends UserGroupData {
  id: string;
  /** Alle Mitglieder, von Hand zugeordnete und die über einen Anbieter. */
  allMembers: string[];
}

export async function groupViews(): Promise<GroupView[]> {
  const [groups, identities, users] = await Promise.all([listGroups(), listIdentities(), listSiteUsers()]);
  const identitiesOf = byUser(identities);
  return groups.map(({ $id, name, role, members, claims }) => ({
    id: $id,
    name,
    role,
    members,
    claims,
    allMembers: users
      .filter((user) => groupsOf(user.$id, [{ members, claims }], identitiesOf(user.$id)).length > 0)
      .map((user) => user.$id),
  }));
}

async function checked(body: Record<string, unknown>, before: UserGroup | null): Promise<UserGroupData> {
  const input = readGroup(body, before);
  const invalid = validateGroup(input);
  if (invalid) throw new ApiError(invalid);
  const [groups, users, providers] = await Promise.all([listGroups(), listSiteUsers(), listProviders()]);
  if (!before && groups.length >= MAX_GROUPS) throw new ApiError(msg('Mehr als {max} Benutzergruppen gehen nicht.', { max: MAX_GROUPS }), 409);
  if (groups.some((group) => group.$id !== before?.$id && group.name.toLowerCase() === input.name.toLowerCase())) {
    throw new ApiError(msg('Eine Benutzergruppe mit dem Namen {name} gibt es schon.', { name: input.name }), 409);
  }
  // Was es nicht mehr gibt, fällt still weg: die Seite kann einen Augenblick alt sein.
  const known = new Set(users.map((user) => user.$id));
  const offered = new Set(providers.map((provider) => provider.$id));
  return { ...input, members: input.members.filter((id) => known.has(id)), claims: input.claims.filter((claim) => offered.has(claim.provider)) };
}

const describe = (group: UserGroupData) =>
  `${group.name}: ${group.role ? ROLE_LABELS[group.role] : 'keine Rolle'}, ${group.members.length} von Hand, Gruppen beim Anbieter: ${group.claims.map((claim) => claim.value).join(', ') || 'keine'}`;

export async function createGroup(body: Record<string, unknown>, session: { userId: string }, actor: Actor): Promise<string> {
  await assertDataWritable('accounts');
  const input = await checked(body, null);
  if (input.role === 'all') await requireOwnPassword(session, body.ownPassword);
  const created = await createDocument<UserGroup>(COLLECTIONS.USER_GROUPS, input);
  sessionsChanged();
  await logAudit({ ...actor, action: 'user_group_created', resource: 'user_group', resourceId: created.$id, details: describe(input) });
  return created.$id;
}

async function getGroup(id: string): Promise<UserGroup> {
  const group = await findDocument<UserGroup>(COLLECTIONS.USER_GROUPS, id);
  if (!group) throw new ApiError(msg('Diese Benutzergruppe gibt es nicht mehr.'), 404);
  return group;
}

export async function changeGroup(id: string, body: Record<string, unknown>, session: { userId: string }, actor: Actor): Promise<void> {
  await assertDataWritable('accounts');
  const before = await getGroup(id);
  const input = await checked(body, before);
  if (widensToAll(before, input)) await requireOwnPassword(session, body.ownPassword);
  await updateDocument<UserGroup>(COLLECTIONS.USER_GROUPS, id, input);
  sessionsChanged();
  await logAudit({ ...actor, action: 'user_group_updated', resource: 'user_group', resourceId: id, details: `${describe(before)} → ${describe(input)}` });
}

export async function removeGroup(id: string, actor: Actor): Promise<void> {
  await assertDataWritable('accounts');
  const group = await getGroup(id);
  await deleteDocument(COLLECTIONS.USER_GROUPS, id);
  sessionsChanged();
  await logAudit({ ...actor, action: 'user_group_removed', resource: 'user_group', resourceId: id, details: group.name });
}
