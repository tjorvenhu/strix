/**
 * Was ein Konto darf (`UserRole` in `lib/access.ts`). Ohne Zeile darf es alles. Mit `website`
 * kommt es nur durch die Anmeldung vor Websites (`site-access.ts`) und nie in die Oberfläche.
 * Durchgesetzt wird es bei jeder Anfrage (`lib/session.ts`) und nicht erst bei der Anmeldung:
 * eine geänderte Rolle gilt sofort, auch in offenen Sitzungen.
 *
 * In einer eigenen Tabelle und nicht in `user_state`: den führt jeder Knoten selbst, die Rolle
 * eines Kontos geht mit dem Abgleich mit (`lib/sync/data.ts`).
 */

import { isUserRole, type UserRole } from '../access';
import { createDocument, deleteDocument, findDocument, listAll, updateDocument } from '../db';
import { COLLECTIONS, type UserRoleRow } from '../types';

/** Eine Rolle, die diese Fassung nicht kennt, darf so wenig wie möglich. */
const known = (row: UserRoleRow): UserRole => (isUserRole(row.role) ? row.role : 'website');

/** Ein Fehler der Datenbank fliegt weiter: aus „nicht lesbar" darf kein Konto werden, das alles darf. */
export async function roleOf(userId: string): Promise<UserRole> {
  const row = await findDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, userId);
  return row ? known(row) : 'all';
}

/** Die Rolle jedes Kontos, das nicht alles darf. */
export async function limitedRoles(): Promise<Map<string, UserRole>> {
  return new Map((await listAll<UserRoleRow>(COLLECTIONS.USER_ROLES)).map((row) => [row.$id, known(row)]));
}

export async function writeRole(userId: string, role: UserRole): Promise<void> {
  const row = await findDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, userId);
  if (role === 'all') {
    if (row) await deleteDocument(COLLECTIONS.USER_ROLES, userId);
  } else if (!row) {
    await createDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, { role }, userId);
  } else if (row.role !== role) {
    await updateDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, userId, { role });
  }
}
