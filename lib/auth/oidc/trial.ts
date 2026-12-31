/**
 * Die Probe-Anmeldung: was der Anbieter wirklich schickt und was Strix daraus machte, ohne dass sich
 * etwas ändert. Meist fehlt am Anfang die Angabe mit den Gruppen, und das sieht man nur hier.
 *
 * Das Ergebnis liegt kurz im Speicher und gehört dem, der die Probe begonnen hat.
 */

import { randomBytes } from 'node:crypto';
import { findDocument } from '../../db';
import { COLLECTIONS, type UserIdentity } from '../../types';
import { listGroups } from '../groups';
import { findUserByEmail } from '../users';
import { identityId } from './accounts';
import type { Finished } from './flow';
import { groupsOf, ownsAddress, refusedBy, type Identity } from './rules';

export interface TrialResult {
  provider: string;
  identity: Identity;
  /** Die Namen aller Angaben im Token, für die Suche nach der mit den Gruppen. */
  claims: string[];
  refused: ReturnType<typeof refusedBy>;
  /** Was eine echte Anmeldung täte. */
  outcome: 'known' | 'linked' | 'created' | 'conflict' | 'unverified' | 'no_account';
  /** Die Benutzergruppen, zu denen er dadurch gehörte. */
  groups: string[];
}

const KEEP_MS = 10 * 60 * 1000;
const g = globalThis as typeof globalThis & { __strixOidcTrials?: Map<string, { userId: string; until: number; result: TrialResult }> };
const trials = (g.__strixOidcTrials ??= new Map());

export async function rememberTrial({ provider, identity, claims }: Finished, userId: string): Promise<string> {
  const now = Date.now();
  for (const [id, trial] of trials) if (trial.until < now) trials.delete(id);

  const known = await findDocument<UserIdentity>(COLLECTIONS.USER_IDENTITIES, identityId(provider.$id, identity.subject));
  const existing = known || !identity.email ? null : await findUserByEmail(identity.email);
  const groups = groupsOf(known?.userId ?? '', await listGroups(), [{ provider: provider.$id, userId: '', groups: identity.groups }]);
  const id = randomBytes(12).toString('base64url');
  trials.set(id, {
    userId,
    until: now + KEEP_MS,
    result: {
      provider: provider.name,
      identity,
      claims: Object.keys(claims).sort(),
      refused: refusedBy(provider, identity),
      outcome: known ? 'known' : existing ? (identity.emailVerified ? 'linked' : 'conflict') : !provider.autoCreate ? 'no_account' : ownsAddress(provider.kind, identity) ? 'created' : 'unverified',
      groups: groups.map((group) => group.name),
    },
  });
  return id;
}

export function readTrial(id: string, userId: string): TrialResult | null {
  const trial = trials.get(id);
  return trial && trial.userId === userId && trial.until > Date.now() ? trial.result : null;
}
