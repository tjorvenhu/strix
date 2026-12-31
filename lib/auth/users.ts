/**
 * Konten. Ein Konto entsteht, ändert sich und vergeht nur über diese Datei.
 *
 * Wer in die Oberfläche kommt, darf dort alles: Strix verwaltet eine Maschine, und
 * wer ihre Konfiguration schreiben darf, hat sie ohnehin ganz. Daneben gibt es Konten,
 * die nur durch die Anmeldung vor Websites kommen (`roles.ts`).
 *
 * ── Warum nicht über `auth().api.*` ──
 *
 * `signUpEmail` legt nebenbei eine Sitzung an (wer ein Konto für jemanden
 * anlegt, wird nicht zu ihm), und `changePassword` stellt beim Beenden
 * der anderen Sitzungen eine neue aus, an der der Nachweis des zweiten Faktors
 * dann nicht mehr hängt. Der `internalAdapter` ist die Ebene darunter: dieselben
 * Schreibvorgänge, ohne den Sitzungsteil.
 *
 * Gehasht und geprüft wird trotzdem nicht hier, sondern über `ctx.password`.
 * Ein eigener Hash wäre die zweite Quelle für dasselbe Format.
 *
 * ── Was daneben liegt ──
 *
 * Konto und Passwort stehen in `auth_users` und `auth_accounts`. Der zweite
 * Faktor (`two_factor`), die letzte Anmeldung und die Sprache (`user_state`) sind Zeilen von
 * Strix, gekoppelt über die Kennung des Kontos. Wer ein Konto löscht, nimmt sie
 * hier mit.
 *
 * ── Auf einem Folgeknoten ──
 *
 * Konten kommen dort mit dem Abgleich vom Hauptknoten (`lib/sync/data.ts`).
 * Anlegen, Entfernen und ein neues Passwort lehnt diese Datei dort ab: der
 * nächste Abgleich nähme es zurück. Sprache und letzte Anmeldung
 * (`user_state`) führt jeder Knoten selbst.
 */

import { randomBytes } from 'node:crypto';
import { deleteDocument, findDocument, listAll, upsertDocument } from '../db';
import { countPasskeysByUser } from '../db/auth-tables';
import { ApiError } from '../api';
import { isLocale, msg, type Locale } from '../i18n';
import { has2FAEnabled, remove2FA } from '../two-factor';
import { assertDataWritable } from '../sync/role';
import { validateEmail, validatePassword } from '../validation';
import { COLLECTIONS, type TwoFactorConfig, type UserState } from '../types';
import { auth } from './config';
import type { UserRole } from '../access';
import { exclusive } from '../exclusive';
import { limitedRoles, roleOf, writeRole } from './roles';
import { sessionsChanged } from './session-cache';

/** Better-Auths Name für die Anmeldung mit E-Mail und Passwort. */
const CREDENTIAL_PROVIDER = 'credential';

/** Postgres: unique_violation. */
const UNIQUE_VIOLATION = '23505';

/**
 * Ein Konto, wie die Oberfläche es kennt. `$id`/`$createdAt` sind die Feldnamen
 * aus `lib/db`, damit die Seiten nicht zwei Schreibweisen kennen müssen.
 */
export interface PublicUser {
  $id: string;
  $createdAt: string;
  email: string;
  name: string;
  role: UserRole;
  totpEnabled: boolean;
  passkeyCount: number;
  lastLoginAt: string | null;
}

interface AuthUserRecord {
  $id: string;
  $createdAt: string;
  name: string;
  email: string;
}

type AdapterUser = {
  id: string;
  name?: string | null;
  email: string;
  createdAt?: Date | string | null;
};

function toRecord(user: AdapterUser): AuthUserRecord {
  const created = user.createdAt ? new Date(user.createdAt) : null;
  return {
    $id: user.id,
    // Die Spalte ist Pflicht. Der Rückfall steht da, weil `createdAt` im Typ des
    // Adapters fehlen darf und ein `Invalid Date` in der Liste schlechter wäre.
    $createdAt: (created && !Number.isNaN(created.getTime()) ? created : new Date(0)).toISOString(),
    name: user.name ?? '',
    email: user.email,
  };
}

async function context() {
  return (await auth()).$context;
}

function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Drizzle reicht den Fehler der Datenbank als `cause` weiter. */
function isUniqueViolation(err: unknown): boolean {
  const error = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return error?.code === UNIQUE_VIOLATION || error?.cause?.code === UNIQUE_VIOLATION;
}

export async function countUsers(): Promise<number> {
  return (await context()).internalAdapter.countTotalUsers();
}

/**
 * Alle Konten, nach Adresse sortiert.
 *
 * `listUsers()` des Adapters setzt ohne Argument kein `LIMIT`, anders als
 * `listDocuments`. Eine stille Obergrenze wäre hier auch falsch: die Liste ist
 * die Antwort auf „wer kommt in dieses Werkzeug hinein".
 */
export async function listUsers(): Promise<PublicUser[]> {
  const ctx = await context();
  const [users, twoFactor, states, passkeys, roles] = await Promise.all([
    ctx.internalAdapter.listUsers() as Promise<AdapterUser[]>,
    listAll<TwoFactorConfig>(COLLECTIONS.TWO_FACTOR),
    listAll<UserState>(COLLECTIONS.USER_STATE),
    countPasskeysByUser(),
    limitedRoles(),
  ]);
  const withTotp = new Set(twoFactor.filter((row) => row.enabled).map((row) => row.userId));
  const lastLogin = new Map(states.map((row) => [row.$id, row.lastLoginAt]));

  return users
    .map(toRecord)
    .map((user) => ({
      ...user,
      role: roles.get(user.$id) ?? ('all' as const),
      totpEnabled: withTotp.has(user.$id),
      passkeyCount: passkeys.get(user.$id) ?? 0,
      lastLoginAt: lastLogin.get(user.$id) ?? null,
    }))
    .sort((a, b) => a.email.localeCompare(b.email));
}

/** Für wen sich eine Website freigeben lässt, nach Adresse sortiert. */
export async function listSiteUsers(): Promise<{ $id: string; name: string; email: string }[]> {
  const users = (await (await context()).internalAdapter.listUsers()) as AdapterUser[];
  return users
    .map(toRecord)
    .map(({ $id, name, email }) => ({ $id, name, email }))
    .sort((a, b) => a.email.localeCompare(b.email));
}

/** Ein Konto. Fragt nur seine Zeilen, nicht die aller Konten. */
export async function getUser(id: string): Promise<PublicUser | null> {
  const user = (await (await context()).internalAdapter.findUserById(id)) as AdapterUser | null;
  if (!user) return null;
  const [totpEnabled, state, passkeys, role] = await Promise.all([
    has2FAEnabled(id),
    userState(id),
    countPasskeysByUser(),
    roleOf(id),
  ]);
  return {
    ...toRecord(user),
    role,
    totpEnabled,
    passkeyCount: passkeys.get(id) ?? 0,
    lastLoginAt: state?.lastLoginAt ?? null,
  };
}

/** Better-Auth schreibt die Adresse selbst klein, beim Anlegen wie beim Suchen. */
export async function findUserByEmail(email: string): Promise<{ $id: string; email: string; name: string } | null> {
  const found = await (await context()).internalAdapter.findUserByEmail(normaliseEmail(email));
  return found?.user ? toRecord(found.user as AdapterUser) : null;
}

/**
 * Konto anlegen, mit Passwort.
 *
 * Zwei Zeilen, in dieser Reihenfolge: das Konto in `auth_users`, der Zugang in
 * `auth_accounts`. Genau das macht `signUpEmail` intern auch.
 *
 * `emailVerified: true`: Konten legt an, wer schon eines hat, eine
 * Bestätigungsmail fordert niemand an.
 *
 * `id` setzt nur die Ersteinrichtung. Dort ist die feste Kennung der Schutz vor
 * zwei gleichzeitigen Anfragen: die zweite läuft in den Primärschlüssel.
 *
 * Die Rolle steht, bevor es das Konto gibt. Ein Konto ohne Rollenzeile darf alles, und auch ohne
 * Zugang wäre es nicht harmlos: „Passwort vergessen“ legt den Zugang an. Scheitert ein Schritt,
 * bleibt nichts Halbes zurück.
 */
export async function createUser(input: {
  email: string;
  name: string;
  password: string;
  id?: string;
  role?: UserRole;
}): Promise<PublicUser> {
  await assertDataWritable('accounts');
  const email = normaliseEmail(input.email);
  const name = input.name.trim();
  if (!validateEmail(email)) throw new ApiError(msg('Die E-Mail-Adresse ist ungültig.'));
  if (!name || name.length > 100) throw new ApiError(msg('Der Name fehlt oder ist zu lang.'));
  const passwordError = validatePassword(input.password);
  if (passwordError) throw new ApiError(passwordError);

  const duplicate = new ApiError(msg('Für diese E-Mail-Adresse gibt es schon ein Konto.'), 409);
  if (await findUserByEmail(email)) throw duplicate;

  const ctx = await context();
  const hash = await ctx.password.hash(input.password);

  const id = input.id ?? randomBytes(16).toString('hex');
  const role = input.role ?? 'all';
  let created: AdapterUser | null = null;
  try {
    if (role !== 'all') await writeRole(id, role);
    created = (await ctx.internalAdapter.createUser(
      { id, name, email, emailVerified: true },
      { method: 'email-password' }
    )) as AdapterUser | null;
    // Ohne Zeile darf kein Zugang entstehen, sonst stünde ein Passwort ohne Konto da.
    if (!created) throw new Error('Das Konto konnte nicht angelegt werden.');
    await ctx.internalAdapter.linkAccount({
      userId: created.id,
      providerId: CREDENTIAL_PROVIDER,
      accountId: created.id,
      password: hash,
    });
  } catch (err) {
    try {
      // Erst das Konto, dann seine Einschränkung. Ein vorhandenes mit dieser Kennung bleibt stehen.
      if (created) await ctx.internalAdapter.deleteUser(id);
      if (role !== 'all') await writeRole(id, 'all');
    } catch (undoErr) {
      console.error('[auth] Ein halb angelegtes Konto ließ sich nicht entfernen:', undoErr);
    }
    throw isUniqueViolation(err) ? duplicate : err;
  }

  return { ...toRecord(created), role, totpEnabled: false, passkeyCount: 0, lastLoginAt: null };
}

async function credentialHash(userId: string): Promise<string | null> {
  const ctx = await context();
  const accounts = (await ctx.internalAdapter.findAccounts(userId)) as {
    providerId: string;
    password?: string | null;
  }[];
  return accounts.find((account) => account.providerId === CREDENTIAL_PROVIDER)?.password ?? null;
}

/**
 * Wann das Passwort hinter einer Adresse zuletzt gesetzt wurde, `null` ohne Konto. An der Zeile
 * des Zugangs ändert sich sonst nichts, eine Anmeldung fasst sie nicht an.
 *
 * Auch ohne Konto zwei Abfragen: sonst verriete die Dauer, ob es eines gibt.
 */
export async function passwordChangedAt(email: string): Promise<number | null> {
  const user = await findUserByEmail(email);
  const accounts = (await (await context()).internalAdapter.findAccounts(user?.$id ?? '')) as {
    providerId: string;
    updatedAt: Date | string;
  }[];
  const account = accounts.find((entry) => entry.providerId === CREDENTIAL_PROVIDER);
  return account ? new Date(account.updatedAt).getTime() : null;
}

/** Stimmt das Passwort dieses Kontos? Für Schritte, die eine offene Sitzung allein nicht tragen soll. */
export async function verifyPassword(userId: string, password: string): Promise<boolean> {
  const hash = await credentialHash(userId);
  if (!hash) return false;
  return (await context()).password.verify({ hash, password });
}

/**
 * Das eigene Passwort ändern. Verlangt das aktuelle.
 *
 * Ein Konto ohne `credential`-Zeile bekäme über `updatePassword` stillschweigend
 * kein Passwort. Das gibt es hier nicht (jedes Konto entsteht mit einem), und
 * ohne Zeile scheitert schon die Prüfung des aktuellen.
 */
export async function changePassword(userId: string, current: string, next: string): Promise<void> {
  await assertDataWritable('accounts');
  if (!(await verifyPassword(userId, current))) throw new ApiError(msg('Das aktuelle Passwort stimmt nicht.'));
  const passwordError = validatePassword(next);
  if (passwordError) throw new ApiError(passwordError);

  const ctx = await context();
  await ctx.internalAdapter.updatePassword(userId, await ctx.password.hash(next));
  sessionsChanged();
}

/**
 * Das Passwort eines anderen Kontos setzen, ohne das alte zu kennen. Seine Sitzungen
 * enden, und mit dem nächsten Angleichen gilt auch keine Anmeldung vor Websites mehr.
 */
export async function setPassword(userId: string, actingUserId: string, next: string): Promise<void> {
  await assertDataWritable('accounts');
  if (userId === actingUserId) throw new ApiError(msg('Das eigene Passwort ändern Sie unter „Konto“.'));
  const passwordError = validatePassword(next);
  if (passwordError) throw new ApiError(passwordError);

  const ctx = await context();
  await ctx.internalAdapter.updatePassword(userId, await ctx.password.hash(next));
  await ctx.internalAdapter.deleteUserSessions(userId);
  sessionsChanged();
}

/** Alle Sitzungen eines Kontos beenden. */
export async function endSessions(userId: string): Promise<void> {
  await (await context()).internalAdapter.deleteUserSessions(userId);
  sessionsChanged();
}

/**
 * Ein anderes Konto herabstufen oder entfernen. Dass danach noch jemand alles darf, folgt daraus, wer
 * es tut: das eigene Konto ist tabu, und wer es tut, darf in diesem Augenblick selbst alles. Dafür
 * geht es nacheinander, sonst nähmen zwei Konten einander gleichzeitig die Rechte.
 */
function managing<T>(actingUserId: string, task: () => Promise<T>): Promise<T> {
  return exclusive('accounts', async () => {
    const [role, known] = await Promise.all([roleOf(actingUserId), context().then((ctx) => ctx.internalAdapter.findUserById(actingUserId))]);
    // Ein eben entferntes Konto hat keine Zeile, und keine Zeile heißt „Alles“.
    if (!known || role !== 'all') throw new ApiError(msg('Ihr Konto darf keine Konten mehr verwalten. Laden Sie die Seite neu.'), 403);
    return task();
  });
}

/** Was ein Konto darf. Gilt sofort, auch in offenen Sitzungen. */
export async function setRole(userId: string, actingUserId: string, role: UserRole): Promise<void> {
  await assertDataWritable('accounts');
  if (userId === actingUserId) throw new ApiError(msg('Die Rolle des eigenen Kontos lässt sich nicht ändern.'));
  await managing(actingUserId, () => writeRole(userId, role));
  if (role === 'website') await endSessions(userId);
  sessionsChanged();
}

/**
 * E-Mail und Passwort prüfen, ohne eine Sitzung anzulegen: für die Anmeldung vor Websites.
 * Gibt es das Konto nicht, wird trotzdem gerechnet, damit die Dauer es nicht verrät.
 */
export async function checkCredentials(
  email: string,
  password: string
): Promise<{ $id: string; email: string; name: string } | null> {
  const user = validateEmail(normaliseEmail(email)) ? await findUserByEmail(email) : null;
  if (!user) {
    await (await context()).password.hash(password);
    return null;
  }
  return (await verifyPassword(user.$id, password)) ? user : null;
}

/** Was Strix selbst zu einem Konto führt. `null`: noch nichts. */
const userState = (userId: string) => findDocument<UserState>(COLLECTIONS.USER_STATE, userId);

async function patchUserState(userId: string, patch: Partial<UserState>): Promise<void> {
  await upsertDocument<UserState>(COLLECTIONS.USER_STATE, userId, patch, { lastLoginAt: null });
}

/** Eine abgeschlossene Anmeldung festhalten. Die Anmeldung gilt auch ohne den Vermerk. */
export async function recordLogin(userId: string): Promise<void> {
  await patchUserState(userId, { lastLoginAt: new Date().toISOString() }).catch((err) =>
    console.error('[auth] Letzte Anmeldung nicht vermerkt:', err)
  );
}

/** Die gewählte Sprache des Kontos, `null` ohne Wahl. */
export async function getUserLocale(userId: string): Promise<Locale | null> {
  const locale = (await userState(userId))?.locale;
  return isLocale(locale) ? locale : null;
}

/** Ob das Fenster „Konto absichern“ für dieses Konto schon weggeklickt wurde. */
export async function securityPromptDismissed(userId: string): Promise<boolean> {
  return Boolean((await userState(userId))?.securityPromptDismissedAt);
}

/** Das Fenster „Konto absichern“ nicht mehr zeigen. Wirft, wie die Sprache: sonst käme es wieder. */
export async function dismissSecurityPrompt(userId: string): Promise<void> {
  await patchUserState(userId, { securityPromptDismissedAt: new Date().toISOString() });
}

/** Die Sprache am Konto speichern. Anders als die letzte Anmeldung muss das klappen: es wirft. */
export async function setUserLocale(userId: string, locale: Locale): Promise<void> {
  await patchUserState(userId, { locale });
}

/**
 * Konto löschen, samt Zugängen, Sitzungen und Passkeys.
 *
 * `deleteUser` des Adapters räumt `auth_accounts` und `auth_sessions` mit ab,
 * die Passkeys hängen am Fremdschlüssel: wer gelöscht wird, ist sofort draußen.
 */
export async function deleteUser(userId: string, actingUserId: string): Promise<void> {
  await assertDataWritable('accounts');
  if (userId === actingUserId) throw new ApiError(msg('Das eigene Konto lässt sich nicht entfernen.'));

  await managing(actingUserId, async () => (await context()).internalAdapter.deleteUser(userId));
  sessionsChanged();

  await remove2FA(userId);
  await deleteDocument(COLLECTIONS.USER_STATE, userId);
  // Zuletzt: bis das Konto weg ist, bleibt es, was es war.
  await writeRole(userId, 'all');
}
