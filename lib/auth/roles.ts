/**
 * Was ein Konto darf (`UserRole` in `lib/access.ts`). Ohne Zeile darf es alles. Mit `website`
 * kommt es nur durch die Anmeldung vor Websites (`site-access.ts`) und nie in die Oberfläche.
 * Durchgesetzt wird es bei jeder Anfrage (`lib/session.ts`) und nicht erst bei der Anmeldung:
 * eine geänderte Rolle gilt sofort, auch in offenen Sitzungen.
 *
 * Eine Benutzergruppe kann mehr geben als die eigene Rolle, nie weniger (`strongestRole`). Gerechnet
 * wird das bei jeder Frage und nirgends gespeichert: eine geänderte Gruppe gilt genauso sofort.
 *
 * In einer eigenen Tabelle und nicht in `user_state`: den führt jeder Knoten selbst, die Rolle
 * eines Kontos geht mit dem Abgleich mit (`lib/sync/data.ts`).
 */

import { isUserRole, type UserRole } from '../access';
import { createDocument, deleteDocument, findDocument, listAll, updateDocument } from '../db';
import { COLLECTIONS, type UserRoleRow } from '../types';
import { listGroups, listIdentities } from './groups';
import { groupsOf, strongestRole } from './oidc/rules';

/** Was an einem Konto selbst eingestellt ist, ohne seine Benutzergruppen. */
export interface OwnRole {
  role: UserRole;
  blocked: boolean;
}

/** Ein gesperrtes Konto hat keine Rolle. Als eigener Wert, damit keine Abfrage es übersieht. */
export type Standing = UserRole | 'blocked';

const UNLIMITED: OwnRole = { role: 'all', blocked: false };

/** Eine Rolle, die diese Fassung nicht kennt, darf so wenig wie möglich. */
const known = (row: UserRoleRow): OwnRole => ({ role: isUserRole(row.role) ? row.role : 'website', blocked: row.blocked === true });

/** Ein Fehler der Datenbank fliegt weiter: aus „nicht lesbar" darf kein Konto werden, das alles darf. */
export async function ownRole(userId: string): Promise<OwnRole> {
  const row = await findDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, userId);
  return row ? known(row) : UNLIMITED;
}

/** Was ein Konto jetzt darf, mit seinen Benutzergruppen. */
export async function roleOf(userId: string): Promise<Standing> {
  const own = await ownRole(userId);
  return own.blocked ? 'blocked' : groupsRole(userId, own);
}

/** Dasselbe, als wäre es nicht gesperrt. */
export async function groupsRole(userId: string, given?: OwnRole): Promise<UserRole> {
  const own = given ?? (await ownRole(userId));
  if (own.role === 'all') return 'all';
  const groups = (await listGroups()).filter((group) => group.role !== null);
  return groups.length === 0 ? own.role : strongestRole(own.role, groupsOf(userId, groups, await listIdentities(userId)));
}

/** Die eigene Rolle jedes Kontos, das eingeschränkt oder gesperrt ist. */
export async function limitedRoles(): Promise<Map<string, OwnRole>> {
  return new Map((await listAll<UserRoleRow>(COLLECTIONS.USER_ROLES)).map((row) => [row.$id, known(row)]));
}

export async function writeRole(userId: string, { role, blocked }: OwnRole): Promise<void> {
  const row = await findDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, userId);
  if (role === 'all' && !blocked) {
    if (row) await deleteDocument(COLLECTIONS.USER_ROLES, userId);
  } else if (!row) {
    await createDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, { role, blocked }, userId);
  } else if (row.role !== role || (row.blocked === true) !== blocked) {
    await updateDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, userId, { role, blocked });
  }
}

/** Als gäbe es keine Einschränkung: für ein Konto, das es nicht mehr gibt. */
export const clearRole = (userId: string) => writeRole(userId, UNLIMITED);
