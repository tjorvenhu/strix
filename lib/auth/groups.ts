/**
 * Benutzergruppen und die Konten bei fremden Anbietern: lesen und schreiben, ohne Regeln darüber.
 * Wer wozu gehört, rechnet `groupsOf` (`oidc/rules.ts`), und zwar aus dem, was der Anbieter bei der
 * letzten Anmeldung geschickt hat: eine geänderte Zuordnung gilt sofort und nicht erst danach.
 *
 * Ein ausgeschalteter Anbieter zählt nirgends mit: seine Konten stehen da, als hätte er sie nie
 * geschickt.
 */

import { listAll, Query } from '../db';
import { COLLECTIONS, type IdentityProvider, type UserGroup, type UserIdentity } from '../types';

export async function listGroups(): Promise<UserGroup[]> {
  return (await listAll<UserGroup>(COLLECTIONS.USER_GROUPS)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

export async function listProviders(): Promise<IdentityProvider[]> {
  return (await listAll<IdentityProvider>(COLLECTIONS.IDENTITY_PROVIDERS)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Die Konten bei eingeschalteten Anbietern, eines Benutzers oder aller. */
export async function listIdentities(userId?: string): Promise<UserIdentity[]> {
  const rows = await listAll<UserIdentity>(COLLECTIONS.USER_IDENTITIES, userId === undefined ? [] : [Query.equal('userId', userId)]);
  if (rows.length === 0) return rows;
  const enabled = new Set((await listProviders()).filter((provider) => provider.enabled).map((provider) => provider.$id));
  return rows.filter((row) => enabled.has(row.provider));
}

/** Die Verbindungen je Benutzer, einmal sortiert: mit vielen Konten ginge jede Frage sonst über alle. */
export function byUser(identities: readonly UserIdentity[]): (userId: string) => readonly UserIdentity[] {
  const rows = Map.groupBy(identities, (row) => row.userId);
  return (userId) => rows.get(userId) ?? [];
}

/** Die eingeschalteten Anbieter, für die Knöpfe auf einer Anmeldeseite. */
export async function loginProviders(): Promise<{ id: string; name: string; kind: IdentityProvider['kind'] }[]> {
  return (await listProviders()).filter((provider) => provider.enabled).map(({ $id, name, kind }) => ({ id: $id, name, kind }));
}
