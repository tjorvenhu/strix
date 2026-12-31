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

import { randomBytes } from 'node:crypto';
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

/** Was in den Zeilen steht, mit dem Zeichen der letzten Sperre (`blockMark`). */
export interface StoredRole extends OwnRole {
  mark: string | null;
}

const stored = (row: UserRoleRow): StoredRole => ({ ...known(row), mark: row.blockMark ?? null });

export async function storedRoles(): Promise<Map<string, StoredRole>> {
  return new Map((await listAll<UserRoleRow>(COLLECTIONS.USER_ROLES)).map((row) => [row.$id, stored(row)]));
}

export async function storedRole(userId: string): Promise<StoredRole> {
  const row = await findDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, userId);
  return row ? stored(row) : { ...UNLIMITED, mark: null };
}

/** Die eigene Rolle jedes Kontos, das eingeschränkt oder gesperrt ist. */
export async function limitedRoles(): Promise<Map<string, OwnRole>> {
  const limited = [...(await storedRoles())].filter(([, { role, blocked }]) => role !== 'all' || blocked);
  return new Map(limited.map(([id, { role, blocked }]) => [id, { role, blocked }]));
}

/** `mark`: das Zeichen vom Hauptknoten. Ohne Angabe entsteht mit jeder neuen Sperre eines. */
export async function writeRole(userId: string, { role, blocked }: OwnRole, mark?: string | null): Promise<void> {
  const row = await findDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, userId);
  const before = row?.blockMark ?? null;
  const blockMark = mark !== undefined ? mark : blocked && row?.blocked !== true ? randomBytes(6).toString('hex') : before;
  if (role === 'all' && !blocked && !blockMark) {
    if (row) await deleteDocument(COLLECTIONS.USER_ROLES, userId);
  } else if (!row) {
    await createDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, { role, blocked, blockMark }, userId);
  } else if (row.role !== role || (row.blocked === true) !== blocked || before !== blockMark) {
    await updateDocument<UserRoleRow>(COLLECTIONS.USER_ROLES, userId, { role, blocked, blockMark });
  }
}

/** Als gäbe es keine Einschränkung: für ein Konto, das es nicht mehr gibt. */
export const clearRole = (userId: string) => writeRole(userId, UNLIMITED, null);
