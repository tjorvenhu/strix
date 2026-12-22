/**
 * Die zwei Arten von Konten. Ohne Zeile verwaltet ein Konto Strix und darf alles; mit
 * `website` kommt es nur durch die Anmeldung vor Websites (`site-access.ts`) und nie in die
 * Oberfläche. Durchgesetzt wird das in `getSession` (`lib/session.ts`), nicht erst bei der
 * Anmeldung: eine Sitzung aus der Zeit davor nützt danach nichts mehr.
 *
 * In einer eigenen Tabelle und nicht in `user_state`: den führt jeder Knoten selbst, die Art
 * eines Kontos geht mit dem Abgleich mit (`lib/sync/data.ts`).
 */

import { createDocument, deleteDocument, getDocument, listAll, NotFoundError } from '../db';
import { COLLECTIONS, type UserRole, type UserRoleRow } from '../types';

export function isUserRole(value: unknown): value is UserRole {
  return value === 'admin' || value === 'website';
}

/** Ein Fehler der Datenbank fliegt weiter: aus „nicht lesbar" darf kein Konto werden, das alles darf. */
export async function roleOf(userId: string): Promise<UserRole> {
  try {
    await getDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, userId);
    return 'website';
  } catch (err) {
    if (err instanceof NotFoundError) return 'admin';
    throw err;
  }
}

export async function websiteUsers(): Promise<Set<string>> {
  return new Set((await listAll<UserRoleRow>(COLLECTIONS.USER_ROLES)).map((row) => row.$id));
}

export async function writeRole(userId: string, role: UserRole): Promise<void> {
  if ((await roleOf(userId)) === role) return;
  if (role === 'website') await createDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, { role: 'website' }, userId);
  else await deleteDocument(COLLECTIONS.USER_ROLES, userId);
}
