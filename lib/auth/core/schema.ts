/**
 * Die Tabellen, die Better-Auth erwartet, als Drizzle-Schema.
 *
 * Ihre Form gibt die Bibliothek vor, nicht Strix. Deshalb liegen sie hier beim
 * Anmeldedienst und nicht bei den Daten von Strix (`lib/db`): ändert ein
 * Better-Auth-Update eine Tabelle, ist das die eine Stelle, die mitzieht.
 * Angelegt werden sie durch `lib/db/auth-tables.ts`.
 *
 * ── Die Tabellen heißen `auth_*`, nicht `user`/`session`/`account` ──
 *
 * Better-Auths Vorgabe ist `user`, und `USER` ist ein reserviertes Wort in
 * SQL: `select * from user` gibt in Postgres den aktuellen Rollennamen zurück
 * statt einer Fehlermeldung — die stillste Art, eine Abfrage falsch zu
 * beantworten. `session` und `account` sind nicht reserviert, werden hier aber
 * mitgezogen, weil ein Präfix die Tabellen der Anmeldung in `\dt` beieinander
 * hält, statt sie zwischen die Tabellen von Strix zu mischen.
 *
 * Das kostet nichts: der `drizzleAdapter` bekommt die Tabellenobjekte über
 * `authSchemaMap()` und nimmt den physischen Namen von dort. Die Modellnamen
 * der Bibliothek (`user`, `session`, …) bleiben unverändert.
 *
 * ── Alle Zeitstempel sind `timestamptz` ──
 *
 * Better-Auths eigene Vorlage nimmt `timestamp` ohne Zeitzone. Eine Sitzung
 * läuft aber zu einem Zeitpunkt ab, nicht zu einer Uhrzeit: steht der Prozess
 * auf UTC und die Datenbank auf `Europe/Berlin`, verschiebt sich jedes
 * `expires_at` um eine oder zwei Stunden — und zur Zeitumstellung wird eine
 * Stunde doppelt oder gar nicht vergeben. Ein Anmeldetoken, das eine Stunde
 * länger gilt als gedacht, fällt niemandem auf.
 */

import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

const stamp = (name: string) => timestamp(name, { withTimezone: true });

export const authUsers = pgTable('auth_users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: stamp('created_at').notNull().defaultNow(),
  updatedAt: stamp('updated_at').notNull().defaultNow(),
});

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: text('id').primaryKey(),
    expiresAt: stamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    // `cascade`: eine Sitzung ohne Konto ist kein Zustand, sondern ein offener
    // Zugang zu etwas, das es nicht mehr gibt.
    userId: text('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
  },
  (t) => [
    /** „Alle Geräte abmelden" und die Anzeige der aktiven Sitzungen. */
    index('auth_sessions_user_idx').on(t.userId),
    /** Der Aufräumlauf für abgelaufene Sitzungen. */
    index('auth_sessions_expires_idx').on(t.expiresAt),
  ]
);

export const authAccounts = pgTable(
  'auth_accounts',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: stamp('access_token_expires_at'),
    refreshTokenExpiresAt: stamp('refresh_token_expires_at'),
    scope: text('scope'),
    /** Nur bei E-Mail und Passwort belegt; enthält den Hash, nie das Passwort. */
    password: text('password'),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('auth_accounts_user_idx').on(t.userId),
    /**
     * Der Weg jeder Anmeldung: Anbieter plus dessen Konto-ID.
     *
     * Eindeutig und nicht nur indiziert — dasselbe Google-Konto zweimal
     * verknüpft hieße zwei Zeilen, von denen die Bibliothek eine nimmt, und
     * welche, entscheidet die Reihenfolge auf der Platte.
     */
    uniqueIndex('auth_accounts_provider_key').on(t.providerId, t.accountId),
  ]
);

export const authVerifications = pgTable(
  'auth_verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: stamp('expires_at').notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    /**
     * Jede Passwortzurücksetzung und jede Mail-Bestätigung sucht hierüber.
     * Ohne Index ist das ein Seq-Scan über eine Tabelle, die nur wächst, weil
     * benutzte Einträge nicht sofort verschwinden.
     */
    index('auth_verifications_identifier_idx').on(t.identifier),
    index('auth_verifications_expires_idx').on(t.expiresAt),
  ]
);

/**
 * Der zweite Faktor, wie Better-Auth ihn ablegte. Strix benutzt die Tabelle nicht
 * (`lib/two-factor.ts`), bestehende Datenbanken haben sie aber: sie bleibt.
 */
export const authTwoFactors = pgTable(
  'auth_two_factors',
  {
    id: text('id').primaryKey(),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
  },
  (t) => [index('auth_two_factors_user_idx').on(t.userId)]
);

/**
 * Passkeys (WebAuthn).
 *
 * Die Spalten gibt das Plugin `@better-auth/passkey` vor. Die Eigenschaften
 * heißen deshalb wie dort (`credentialID`, nicht `credentialId`): der Adapter
 * ordnet über den Namen der Eigenschaft zu, nicht über den der Spalte.
 *
 * Hier liegt kein Geheimnis. `public_key` ist der öffentliche Teil, der
 * private verlässt das Gerät des Benutzers nie. Die Zeile muss deshalb nicht
 * verschlüsselt werden, und ein Abzug der Tabelle öffnet kein Konto.
 */
export const authPasskeys = pgTable(
  'auth_passkeys',
  {
    id: text('id').primaryKey(),
    /** Vom Benutzer vergebener Name, z. B. „MacBook" oder „iPhone". */
    name: text('name'),
    publicKey: text('public_key').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    credentialID: text('credential_id').notNull(),
    /** Zähler der Signaturen. Geht er zurück, wurde der Schlüssel kopiert. */
    counter: integer('counter').notNull(),
    /** `singleDevice` oder `multiDevice` (mit der Cloud des Herstellers abgeglichen). */
    deviceType: text('device_type').notNull(),
    backedUp: boolean('backed_up').notNull(),
    transports: text('transports'),
    createdAt: stamp('created_at').defaultNow(),
    /** Kennung des Gerätemodells, für eine lesbare Bezeichnung in der Liste. */
    aaguid: text('aaguid'),
  },
  (t) => [
    index('auth_passkeys_user_idx').on(t.userId),
    /**
     * Eindeutig: die Anmeldung findet den Benutzer allein über diese Kennung.
     * Zwei Zeilen mit derselben hießen, dass die Reihenfolge auf der Platte
     * entscheidet, wer angemeldet wird.
     */
    uniqueIndex('auth_passkeys_credential_key').on(t.credentialID),
  ]
);

/** Was `drizzleAdapter` als `schema` erwartet: Modellname → Tabelle. */
export function authSchemaMap() {
  return {
    user: authUsers,
    session: authSessions,
    account: authAccounts,
    verification: authVerifications,
    twoFactor: authTwoFactors,
    passkey: authPasskeys,
  };
}
