/**
 * Vom Konto beim Anbieter zum Benutzer in Strix: finden, verbinden, anlegen.
 *
 * ── Woran ein Konto hängt ──
 *
 * An Anbieter und `sub`, nie an der E-Mail-Adresse. Die Adresse zählt nur beim ersten Mal und nur,
 * wenn der Anbieter sie bestätigt: sonst käme in ein fremdes Konto, wer dort dessen Adresse einträgt.
 * Ein Konto, das alles darf, verbindet sich auch dann nicht von selbst, sondern nur aus einer
 * angemeldeten Sitzung: dafür reicht das Wort des Anbieters nicht. Und je Anbieter hat ein Benutzer
 * eine Verbindung: eine Adresse, die dort neu vergeben wurde, erbt nicht das alte Konto.
 *
 * ── Was ein neues Konto darf ──
 *
 * „Nur Websites“, und das heißt ohne Freigabe: nichts. Mehr geben nur Benutzergruppen, und die legt
 * jemand mit „Alles“ an. Es entsteht nur mit bestätigter Adresse: Ziele bekommen sie als `Remote-User`
 * und hielten sonst jeden für den, dessen Adresse er beim Anbieter eingetragen hat.
 */

import { createHash } from 'node:crypto';
import { createDocument, findDocument, listDocuments, Query, updateDocument } from '../../db';
import { exclusive } from '../../exclusive';
import { isReplica } from '../../sync/role';
import { COLLECTIONS, type IdentityProvider, type UserIdentity } from '../../types';
import { validateEmail } from '../../validation';
import { sessionsChanged } from '../session-cache';
import { groupsRole } from '../roles';
import { createUser, findUserByEmail, getUser } from '../users';
import { ownsAddress, refusedBy, type Identity, type LoginProblem } from './rules';

/** Warum es nicht geht: `problem` für die Person, `detail` für das Protokoll. */
export class LoginRefused extends Error {
  constructor(
    readonly problem: LoginProblem,
    readonly detail: string
  ) {
    super(detail);
    this.name = 'LoginRefused';
  }
}

export const identityId = (provider: string, subject: string) => createHash('sha256').update(`${provider}\n${subject}`).digest('hex').slice(0, 40);

export interface Account {
  user: { $id: string; email: string; name: string };
  /** Was dabei entstanden ist, für das Protokoll. */
  outcome: 'known' | 'linked' | 'created';
}

const REFUSALS: Record<NonNullable<ReturnType<typeof refusedBy>>, string> = {
  domain: 'Mail-Domain nicht zugelassen',
  unverified: 'Der Anbieter bestätigt die E-Mail-Adresse nicht',
  group: 'in keiner zugelassenen Gruppe',
  groups_unknown: 'Der Anbieter hat keine Auskunft über die Gruppen gegeben (zu viele Gruppen?)',
};

/** Was der Anbieter gerade gesagt hat, festhalten. Auf einem Folgeknoten gilt, was vom Hauptknoten kam. */
async function remember(provider: IdentityProvider, identity: Identity, userId: string, known: UserIdentity | null): Promise<void> {
  if (await isReplica()) return;
  const row = {
    provider: provider.$id,
    userId,
    subject: identity.subject,
    email: identity.email,
    // Keine Auskunft ist nicht „in keiner Gruppe“: dann gilt weiter, was zuletzt bekannt war.
    groups: identity.groups ?? known?.groups ?? null,
    lastLoginAt: new Date().toISOString(),
  };
  if (known) await updateDocument<UserIdentity>(COLLECTIONS.USER_IDENTITIES, known.$id, row);
  else await createDocument<UserIdentity>(COLLECTIONS.USER_IDENTITIES, row, identityId(provider.$id, identity.subject));
  sessionsChanged();
}

const hasOther = async (provider: IdentityProvider, userId: string): Promise<boolean> =>
  (await listDocuments<UserIdentity>(COLLECTIONS.USER_IDENTITIES, [Query.equal('userId', userId), Query.equal('provider', provider.$id), Query.limit(1)])).length > 0;

/**
 * Der Benutzer hinter einer geprüften Anmeldung. `linkTo`: er ist schon angemeldet und verbindet sich.
 * Wirft `LoginRefused`.
 */
export function accountFor(provider: IdentityProvider, identity: Identity, linkTo: string | null = null): Promise<Account> {
  const id = identityId(provider.$id, identity.subject);
  // Zwei Tabs mit derselben ersten Anmeldung legten sonst zwei Konten an.
  return exclusive(`identity:${id}`, async () => {
    const who = `${provider.name}: ${identity.email || identity.subject}`;
    const known = await findDocument<UserIdentity>(COLLECTIONS.USER_IDENTITIES, id);
    const refused = refusedBy(provider, identity);
    if (refused) {
      // Was eine Benutzergruppe ihm gab, endet damit schon jetzt und nicht erst mit seiner Sitzung.
      if (known) await remember(provider, identity, known.userId, known);
      throw new LoginRefused('nicht_zugelassen', `${who}, ${REFUSALS[refused]}`);
    }

    if (known) {
      if (linkTo && known.userId !== linkTo) throw new LoginRefused('schon_verbunden', `${who}, schon mit einem anderen Benutzer verbunden`);
      const user = await getUser(known.userId);
      if (!user) throw new LoginRefused('kein_konto', `${who}, das Konto dazu gibt es nicht mehr`);
      await remember(provider, identity, known.userId, known);
      return { user, outcome: 'known' };
    }

    if (await isReplica()) throw new LoginRefused('folgeknoten', `${who}, neue Konten entstehen am Hauptknoten`);
    if (linkTo) {
      const user = await getUser(linkTo);
      if (!user) throw new LoginRefused('kein_konto', `${who}, das Konto dazu gibt es nicht mehr`);
      if (await hasOther(provider, linkTo)) throw new LoginRefused('schon_verbunden', `${who}, der Benutzer hat dort schon eine andere Verbindung`);
      await remember(provider, identity, linkTo, null);
      return { user, outcome: 'linked' };
    }

    if (!validateEmail(identity.email)) throw new LoginRefused('ohne_adresse', `${who}, ohne gültige E-Mail-Adresse`);
    const existing = await findUserByEmail(identity.email);
    if (existing) {
      if (!identity.emailVerified) throw new LoginRefused('konto_vorhanden', `${who}, das Konto gibt es schon, und der Anbieter bestätigt die Adresse nicht`);
      if ((await groupsRole(existing.$id)) === 'all') throw new LoginRefused('konto_vorhanden', `${who}, ein Konto mit „Alles“ verbindet sich nur unter „Konto“`);
      if (await hasOther(provider, existing.$id)) throw new LoginRefused('konto_vorhanden', `${who}, das Konto hängt dort schon an einer anderen Kennung`);
      await remember(provider, identity, existing.$id, null);
      return { user: existing, outcome: 'linked' };
    }

    if (!provider.autoCreate) throw new LoginRefused('kein_konto', `${who}, neue Konten legt der Anbieter nicht an`);
    if (!ownsAddress(provider.kind, identity)) throw new LoginRefused('unbestaetigt', `${who}, ${REFUSALS.unverified}`);
    const user = await createUser({ email: identity.email, name: identity.name || identity.email, password: null, role: 'website' });
    await remember(provider, identity, user.$id, null);
    return { user, outcome: 'created' };
  });
}
