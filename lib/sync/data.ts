/**
 * Der Datenteil eines Pakets: was nicht in einer Datei steht und trotzdem auf
 * beiden Knoten gleich sein soll. Konten samt Benutzergruppen und Anbietern für die Anmeldung,
 * Einstellungen, DNS-Zonen, CNAME-Wege für Zertifikate, API-Keys und das Aussehen (`look.ts`).
 *
 * ── Geheimnisse im Klartext ──
 *
 * Was in der Datenbank verschlüsselt liegt (TOTP-Geheimnis, Zugang einer Zone,
 * SMTP-Passwort, Zugang eines Kanals), ist dort mit dem `encryptionKey` des Knotens verschlüsselt,
 * und der ist auf jedem Knoten ein anderer. Der Hauptknoten entschlüsselt
 * deshalb vor dem Packen, der Folgeknoten verschlüsselt mit seinem eigenen
 * Schlüssel neu. Auf der Leitung schützt der Umschlag (`envelope.ts`), wie die
 * privaten Schlüssel der Zertifikate im selben Paket. `null` an der Stelle
 * eines Geheimnisses heißt: es ließ sich auf dem Hauptknoten nicht lesen.
 *
 * ── Was je Knoten bleibt ──
 *
 * Sitzungen, letzte Anmeldung und Sprache eines Kontos, der Zähler eines
 * Passkeys, wann ein API-Key zuletzt benutzt wurde, der Zustand einer Zone
 * beim Anbieter und der eines Kanals der Benachrichtigungen. Von den Einstellungen die selbsttätigen Updates (zwei Knoten
 * sollen nicht in derselben Minute neu starten) und der Stand der Einrichtung.
 *
 * Rein: keine Datenbank. `tests/sync/data.test.ts` rechnet
 * jede Regel nach.
 */

import { createHash } from 'node:crypto';
import { isUserRole, type UserRole } from '../access';
import { readGroup, readProviderSettings, validateGroup, validateProvider, type ProviderSettings, type UserGroupData } from '../auth/oidc/rules';
import { EXPERIMENTAL_FEATURES, readExperimental, type ExperimentalFeature } from '../haproxy/experimental-features';
import { germanText } from '../i18n/translate';
import type { Settings } from '../types';
import { parseLook, type SyncLook } from './look';

/* ── Konten ── */

export interface SyncUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  createdAt: string;
  role: UserRole;
  blocked: boolean;
  /** Das Zeichen der letzten Sperre (`UserRoleRow`). Fehlt, wenn das Konto nie gesperrt war. */
  blockMark?: string;
}

/** Der Zugang eines Kontos (`auth_accounts`). `password` ist der Hash, wie Better-Auth ihn ablegt. */
export interface SyncAccount {
  id: string;
  accountId: string;
  providerId: string;
  userId: string;
  password: string | null;
  createdAt: string;
}

export interface SyncPasskey {
  id: string;
  name: string | null;
  publicKey: string;
  userId: string;
  credentialId: string;
  /** Geht mit, zählt aber nicht zum Fingerabdruck: jede Anmeldung erhöht ihn. */
  counter: number;
  deviceType: string;
  backedUp: boolean;
  transports: string | null;
  createdAt: string | null;
  aaguid: string | null;
}

export interface SyncTwoFactor {
  userId: string;
  /** Im Klartext. `null`: auf dem Hauptknoten nicht lesbar, das Konto ist dort wie hier ausgesperrt. */
  secret: string | null;
  enabled: boolean;
  /**
   * Die Hashes der Wiederherstellungscodes. Sie hängen am Schlüssel des
   * Knotens, auf dem sie entstanden, und gelten nur dort.
   */
  recoveryCodes: string[];
  recoveryCodesCreatedAt: string | null;
}

/** Ein Anbieter für die Anmeldung (`lib/auth/oidc/`). */
export interface SyncIdentityProvider {
  id: string;
  /** Die Einstellungen ohne das Secret, geprüft wie eine Eingabe in der Oberfläche. */
  settings: ProviderSettings;
  /** Im Klartext. `null`: auf dem Hauptknoten nicht lesbar. */
  clientSecret: string | null;
}

/** Womit ein Konto bei einem Anbieter verbunden ist und welche Gruppen er zuletzt nannte. */
export interface SyncIdentity {
  id: string;
  provider: string;
  userId: string;
  subject: string;
  email: string;
  groups: string[] | null;
}

export interface SyncUserGroup {
  id: string;
  group: UserGroupData;
}

export interface SyncAccounts {
  users: SyncUser[];
  accounts: SyncAccount[];
  passkeys: SyncPasskey[];
  twoFactor: SyncTwoFactor[];
  providers: SyncIdentityProvider[];
  identities: SyncIdentity[];
  groups: SyncUserGroup[];
}

/* ── Einstellungen ── */

/**
 * Die Einstellungen, die auf jedem Knoten gleich sind. Was hier fehlt, stellt
 * jeder Knoten für sich ein (`autoUpdate`, `autoUpdateTime`, `setupStatus`).
 */
export const SYNCED_SETTINGS = [
  'acmeEmail',
  'publicUrl',
  'smtpHost',
  'smtpPort',
  'smtpSecurity',
  'smtpUser',
  'mailFrom',
  'notifyRecipients',
  'notifyEvents',
  'mailLocale',
  'exposure',
  'certificateSource',
  'acmeDirectory',
  'acmeHttpReachable',
  'oidcReturnHost',
  'portalMinutes',
  'dnsWait',
  // Zusammen mit der Datei: dort stehen die Schutzregeln nur, solange der Schalter an ist.
  'experimental',
  'shieldParked',
] as const satisfies readonly (keyof Settings)[];

export type SyncedSettingKey = (typeof SYNCED_SETTINGS)[number];

export type SyncSettingsData = Pick<Settings, SyncedSettingKey> & {
  /** Im Klartext, `null`: keines gesetzt oder auf dem Hauptknoten nicht lesbar. */
  smtpPass: string | null;
};

/* ── Kanäle der Benachrichtigungen ── */

/** Wie zuletzt etwas ankam, führt jeder Knoten für sich (`notification_state`). */
export interface SyncChannel {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
  events: string[];
  /** Adresse, Token und Schlüssel als JSON im Klartext. `null`: auf dem Hauptknoten nicht lesbar. */
  access: string | null;
}

/* ── DNS-Zonen und API-Keys ── */

export interface SyncDnsZone {
  id: string;
  provider: string | null;
  name: string;
  zoneId: string;
  /** Der Zugang im Klartext. `null`: auf dem Hauptknoten nicht lesbar. */
  access: string | null;
}

/** Eine Domain, die über einen CNAME geprüft wird. */
export interface SyncDnsDelegation {
  id: string;
  domain: string;
  kind: 'zone' | 'acme-dns';
  target: string;
  server: string | null;
  /** Der Zugang beim acme-dns-Server im Klartext. `null`: es gibt keinen, oder er ist auf dem Hauptknoten nicht lesbar. */
  access: string | null;
}

export interface SyncServiceToken {
  id: string;
  name: string;
  tokenHash: string;
  prefix: string;
  description: string | null;
  createdBy: string | null;
  revokedAt: string | null;
  scopes: string | null;
  areas: string | null;
  allowedIps: string | null;
}

export interface SyncData {
  accounts: SyncAccounts;
  settings: SyncSettingsData;
  channels: SyncChannel[];
  dnsZones: SyncDnsZone[];
  dnsDelegations: SyncDnsDelegation[];
  serviceTokens: SyncServiceToken[];
  /** Fehlt bei einem Hauptknoten, der es noch nicht überträgt (`look.ts`). */
  look?: SyncLook;
  /** Es kam an, aber dieser Knoten nimmt es nicht an. Das hält die übrigen Teile nicht auf. */
  lookProblem?: string;
}

/**
 * Wie der Schalter über die Leitung geht: alles oder nichts als an und aus. Ein Knoten von vor der Wahl
 * einzelner Funktionen kennt nur das, und nur so rechnen beide denselben Fingerabdruck.
 */
function experimentalOnWire(features: readonly ExperimentalFeature[]): boolean | readonly ExperimentalFeature[] {
  return features.length === 0 ? false : features.length === EXPERIMENTAL_FEATURES.length ? true : features;
}

/** Der Datenteil, wie er im Paket steht. */
export function dataOnWire(data: SyncData): object {
  return { ...data, settings: { ...data.settings, experimental: experimentalOnWire(data.settings.experimental) } };
}

/* ── Fingerabdruck ── */

/** JSON mit sortierten Schlüsseln: dieselben Daten ergeben denselben Text, gleich in welcher Reihenfolge sie gelesen wurden. */
export function canonical(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function digest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

function sorted<T>(rows: readonly T[], key: (row: T) => string): T[] {
  return [...rows].sort((a, b) => {
    const left = key(a);
    const right = key(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

/**
 * Der Fingerabdruck dessen, was aus der Datenbank kommt. Der Zähler eines
 * Passkeys gehört nicht dazu: er steigt mit jeder Anmeldung, auf jedem Knoten
 * für sich.
 */
export function dataFingerprint(data: Pick<SyncData, 'accounts' | 'settings' | 'channels' | 'dnsZones' | 'dnsDelegations' | 'serviceTokens'>): string {
  return digest({
    users: sorted(data.accounts.users, (row) => row.id),
    accounts: sorted(data.accounts.accounts, (row) => row.id),
    passkeys: sorted(data.accounts.passkeys, (row) => row.id).map(({ counter: _counter, ...rest }) => {
      void _counter;
      return rest;
    }),
    twoFactor: sorted(data.accounts.twoFactor, (row) => row.userId).map((row) => ({ ...row, recoveryCodes: [...row.recoveryCodes].sort() })),
    providers: sorted(data.accounts.providers, (row) => row.id),
    identities: sorted(data.accounts.identities, (row) => row.id),
    groups: sorted(data.accounts.groups, (row) => row.id),
    settings: { ...data.settings, notifyRecipients: [...data.settings.notifyRecipients], experimental: experimentalOnWire(data.settings.experimental) },
    channels: sorted(data.channels, (row) => row.id).map((row) => ({ ...row, events: [...row.events].sort() })),
    dnsZones: sorted(data.dnsZones, (row) => row.id),
    dnsDelegations: sorted(data.dnsDelegations, (row) => row.id),
    serviceTokens: sorted(data.serviceTokens, (row) => row.id),
  });
}

/** Der Fingerabdruck des Aussehens, für sich: siehe `look.ts`. */
export function lookFingerprint(look: SyncLook): string {
  return digest(look);
}

/* ── Prüfen, was ankommt ── */

export class SyncDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncDataError';
  }
}

function fail(message: string): never {
  throw new SyncDataError(message);
}

const MAX_ROWS = 5000;
const MAX_TEXT = 64 * 1024;
/** Zugangsdaten einer Zone: bei Infoblox geht ein CA-Zertifikat mit, das allein 64 KB haben darf. */
const MAX_ACCESS = 256 * 1024;

/**
 * So viel nimmt ein Folgeknoten von Name und Beschreibung eines API-Keys an, seit es
 * den Abgleich gibt. Beim Anlegen darf beides länger sein. Der Hauptknoten kürzt es
 * deshalb beim Einsammeln: eine lange Beschreibung lehnte sonst das ganze Paket ab,
 * samt Konfiguration und Zertifikaten.
 */
export const TOKEN_NAME_MAX = 200;
export const TOKEN_DESCRIPTION_MAX = 2000;

type Row = Record<string, unknown>;

function rows(value: unknown, what: string): Row[] {
  if (!Array.isArray(value)) fail(`Im Datenteil fehlen ${what}.`);
  if (value.length > MAX_ROWS) fail(`Der Datenteil nennt zu viele ${what}.`);
  for (const row of value) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) fail(`Im Datenteil stehen ${what} in einer unbekannten Form.`);
  }
  return value as Row[];
}

function text(row: Row, field: string, what: string, max = MAX_TEXT): string {
  const value = row[field];
  if (typeof value !== 'string' || value.length === 0 || value.length > max) fail(`${what}: das Feld ${field} fehlt oder ist zu lang.`);
  return value;
}

function textOrNull(row: Row, field: string, what: string, max = MAX_TEXT): string | null {
  const value = row[field];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length > max) fail(`${what}: das Feld ${field} hat nicht die erwartete Form.`);
  return value;
}

function object(value: unknown, what: string): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${what}: die Angaben haben nicht die erwartete Form.`);
  return value as Row;
}

function flag(row: Row, field: string, what: string): boolean {
  if (typeof row[field] !== 'boolean') fail(`${what}: das Feld ${field} kennt nur an und aus.`);
  return row[field] as boolean;
}

function unique(values: readonly string[], what: string): void {
  if (new Set(values).size !== values.length) fail(`Im Datenteil stehen ${what} doppelt.`);
}

function role(value: unknown): UserRole {
  if (!isUserRole(value)) fail('Konto: die Rolle fehlt oder ist unbekannt.');
  return value as UserRole;
}

function parseAccounts(value: unknown): SyncAccounts {
  if (!value || typeof value !== 'object') fail('Im Datenteil fehlen die Konten.');
  const raw = value as Row;

  const users: SyncUser[] = rows(raw.users, 'Konten').map((row) => ({
    id: text(row, 'id', 'Konto', 200),
    name: typeof row.name === 'string' ? row.name.slice(0, 200) : '',
    email: text(row, 'email', 'Konto', 320),
    emailVerified: row.emailVerified === true,
    image: textOrNull(row, 'image', 'Konto'),
    createdAt: text(row, 'createdAt', 'Konto', 64),
    role: role(row.role),
    blocked: flag(row, 'blocked', 'Konto'),
    ...(row.blockMark ? { blockMark: text(row, 'blockMark', 'Konto', 64) } : {}),
  }));
  // Ein Paket ohne Konto sperrte den Folgeknoten zu: dort käme niemand mehr hinein.
  if (users.length === 0) fail('Der Datenteil nennt kein Konto. Ein Knoten ohne Konto ließe sich nicht mehr bedienen.');
  unique(users.map((user) => user.id), 'Konten');
  unique(users.map((user) => user.email.toLowerCase()), 'E-Mail-Adressen');
  const known = new Set(users.map((user) => user.id));
  const owned = (row: Row, what: string): string => {
    const userId = text(row, 'userId', what, 200);
    if (!known.has(userId)) fail(`${what}: das Konto dazu steht nicht im Datenteil.`);
    return userId;
  };

  const accounts: SyncAccount[] = rows(raw.accounts, 'Zugänge').map((row) => ({
    id: text(row, 'id', 'Zugang', 200),
    accountId: text(row, 'accountId', 'Zugang', 320),
    providerId: text(row, 'providerId', 'Zugang', 100),
    userId: owned(row, 'Zugang'),
    password: textOrNull(row, 'password', 'Zugang', 2000),
    createdAt: text(row, 'createdAt', 'Zugang', 64),
  }));
  unique(accounts.map((account) => account.id), 'Zugänge');
  const admins = new Set(users.filter((user) => user.role === 'all' && !user.blocked).map((user) => user.id));
  if (!accounts.some((account) => account.providerId === 'credential' && account.password && admins.has(account.userId))) {
    fail('Der Datenteil nennt kein Konto mit Passwort, das Strix verwaltet. Am Folgeknoten könnte sich niemand mehr anmelden.');
  }

  const passkeys: SyncPasskey[] = rows(raw.passkeys, 'Passkeys').map((row) => ({
    id: text(row, 'id', 'Passkey', 200),
    name: textOrNull(row, 'name', 'Passkey', 200),
    publicKey: text(row, 'publicKey', 'Passkey'),
    userId: owned(row, 'Passkey'),
    credentialId: text(row, 'credentialId', 'Passkey', 2000),
    counter: Number.isSafeInteger(row.counter) && (row.counter as number) >= 0 ? (row.counter as number) : 0,
    deviceType: text(row, 'deviceType', 'Passkey', 100),
    backedUp: flag(row, 'backedUp', 'Passkey'),
    transports: textOrNull(row, 'transports', 'Passkey', 500),
    createdAt: textOrNull(row, 'createdAt', 'Passkey', 64),
    aaguid: textOrNull(row, 'aaguid', 'Passkey', 200),
  }));
  unique(passkeys.map((passkey) => passkey.id), 'Passkeys');
  unique(passkeys.map((passkey) => passkey.credentialId), 'Passkeys');

  const twoFactor: SyncTwoFactor[] = rows(raw.twoFactor, 'zweite Faktoren').map((row) => {
    const codes = row.recoveryCodes;
    if (!Array.isArray(codes) || codes.length > 100 || codes.some((code) => typeof code !== 'string' || code.length > 200)) {
      fail('Zweiter Faktor: die Wiederherstellungscodes haben nicht die erwartete Form.');
    }
    return {
      userId: owned(row, 'Zweiter Faktor'),
      secret: textOrNull(row, 'secret', 'Zweiter Faktor', 500),
      enabled: flag(row, 'enabled', 'Zweiter Faktor'),
      recoveryCodes: codes as string[],
      recoveryCodesCreatedAt: textOrNull(row, 'recoveryCodesCreatedAt', 'Zweiter Faktor', 64),
    };
  });
  unique(twoFactor.map((row) => row.userId), 'zweite Faktoren');

  const providers: SyncIdentityProvider[] = rows(raw.providers, 'Anbieter für die Anmeldung').map((row) => {
    const settings = readProviderSettings(object(row.settings, 'Anbieter'), null);
    const invalid = validateProvider(settings);
    if (invalid) fail(`Anbieter für die Anmeldung: ${germanText(invalid)}`);
    return { id: text(row, 'id', 'Anbieter', 200), settings, clientSecret: textOrNull(row, 'clientSecret', 'Anbieter', 4000) };
  });
  unique(providers.map((row) => row.id), 'Anbieter für die Anmeldung');
  const offered = new Set(providers.map((row) => row.id));

  const identities: SyncIdentity[] = rows(raw.identities, 'Verbindungen zu Anbietern').map((row) => {
    const groups = row.groups;
    if (groups !== null && (!Array.isArray(groups) || groups.length > 5000 || groups.some((entry) => typeof entry !== 'string'))) {
      fail('Verbindung zu einem Anbieter: die Gruppen haben nicht die erwartete Form.');
    }
    const provider = text(row, 'provider', 'Verbindung', 200);
    if (!offered.has(provider)) fail('Verbindung zu einem Anbieter: der Anbieter dazu steht nicht im Datenteil.');
    return {
      id: text(row, 'id', 'Verbindung', 200),
      provider,
      userId: owned(row, 'Verbindung'),
      subject: text(row, 'subject', 'Verbindung', 1000),
      email: typeof row.email === 'string' ? row.email.slice(0, 320) : '',
      groups: groups as string[] | null,
    };
  });
  unique(identities.map((row) => row.id), 'Verbindungen zu Anbietern');

  const groups: SyncUserGroup[] = rows(raw.groups, 'Benutzergruppen').map((row) => {
    const group = readGroup(object(row.group, 'Benutzergruppe'), null);
    const invalid = validateGroup(group);
    if (invalid) fail(`Benutzergruppe: ${germanText(invalid)}`);
    return { id: text(row, 'id', 'Benutzergruppe', 200), group };
  });
  unique(groups.map((row) => row.id), 'Benutzergruppen');

  return { users, accounts, passkeys, twoFactor, providers, identities, groups };
}

function parseSettings(value: unknown): SyncSettingsData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Im Datenteil fehlen die Einstellungen.');
  const raw = value as Row;
  const out: Row = {};
  for (const key of SYNCED_SETTINGS) {
    if (!(key in raw)) fail(`Im Datenteil fehlt die Einstellung ${key}.`);
    out[key] = raw[key];
  }
  const recipients = raw.notifyRecipients;
  if (!Array.isArray(recipients) || recipients.some((entry) => typeof entry !== 'string')) {
    fail('Die Empfänger der Benachrichtigungen haben nicht die erwartete Form.');
  }
  const events = raw.notifyEvents;
  if (!events || typeof events !== 'object' || Array.isArray(events) || Object.values(events).some((entry) => typeof entry !== 'boolean')) {
    fail('Die Schalter der Benachrichtigungen haben nicht die erwartete Form.');
  }
  if (typeof raw.smtpPort !== 'number' || typeof raw.dnsWait !== 'number' || typeof raw.portalMinutes !== 'number' || typeof raw.acmeHttpReachable !== 'boolean' || !(typeof raw.experimental === 'boolean' || Array.isArray(raw.experimental))) {
    fail('Die Einstellungen haben nicht die erwartete Form.');
  }
  for (const key of ['smtpSecurity', 'mailLocale', 'exposure', 'certificateSource'] as const) {
    if (typeof raw[key] !== 'string') fail(`Die Einstellung ${key} hat nicht die erwartete Form.`);
  }
  for (const key of ['acmeEmail', 'publicUrl', 'smtpHost', 'smtpUser', 'mailFrom', 'acmeDirectory', 'oidcReturnHost', 'shieldParked'] as const) {
    if (raw[key] !== null && typeof raw[key] !== 'string') fail(`Die Einstellung ${key} hat nicht die erwartete Form.`);
  }
  // Ein Hauptknoten mit einer älteren Fassung kennt nur an und aus.
  out.experimental = readExperimental(raw.experimental);
  return { ...(out as Pick<Settings, SyncedSettingKey>), smtpPass: textOrNull(raw, 'smtpPass', 'Einstellungen', 2000) };
}

/**
 * Den Datenteil eines Pakets lesen und jede Angabe prüfen. Wirft
 * `SyncDataError` mit dem Grund. Unbekannte Felder fallen weg: was in die
 * Datenbank geht, steht in den Typen oben.
 */
export function parseSyncData(value: unknown): SyncData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Der Datenteil des Pakets hat nicht die erwartete Form.');
  const raw = value as Row;

  const channels: SyncChannel[] = rows(raw.channels, 'Kanäle der Benachrichtigungen').map((row) => {
    const events = row.events;
    if (!Array.isArray(events) || events.length > 200 || events.some((type) => typeof type !== 'string' || type.length > 100)) {
      fail('Kanal: die Ereignisse haben nicht die erwartete Form.');
    }
    return {
      id: text(row, 'id', 'Kanal', 200),
      name: text(row, 'name', 'Kanal', 200),
      kind: text(row, 'kind', 'Kanal', 50),
      enabled: flag(row, 'enabled', 'Kanal'),
      events: events as string[],
      access: textOrNull(row, 'access', 'Kanal', 8000),
    };
  });
  unique(channels.map((channel) => channel.id), 'Kanäle der Benachrichtigungen');

  const dnsZones: SyncDnsZone[] = rows(raw.dnsZones, 'DNS-Zonen').map((row) => ({
    id: text(row, 'id', 'DNS-Zone', 200),
    provider: textOrNull(row, 'provider', 'DNS-Zone', 50),
    name: text(row, 'name', 'DNS-Zone', 255),
    zoneId: text(row, 'zoneId', 'DNS-Zone', 500),
    access: textOrNull(row, 'access', 'DNS-Zone', MAX_ACCESS),
  }));
  unique(dnsZones.map((zone) => zone.id), 'DNS-Zonen');
  unique(dnsZones.map((zone) => zone.name), 'DNS-Zonen');

  const dnsDelegations: SyncDnsDelegation[] = rows(raw.dnsDelegations, 'CNAME-Wege').map((row) => {
    const kind = row.kind;
    if (kind !== 'zone' && kind !== 'acme-dns') fail('CNAME-Weg: die Art ist unbekannt.');
    return {
      id: text(row, 'id', 'CNAME-Weg', 200),
      domain: text(row, 'domain', 'CNAME-Weg', 255),
      kind: kind as SyncDnsDelegation['kind'],
      target: text(row, 'target', 'CNAME-Weg', 255),
      server: textOrNull(row, 'server', 'CNAME-Weg', 300),
      access: textOrNull(row, 'access', 'CNAME-Weg', 2000),
    };
  });
  unique(dnsDelegations.map((row) => row.id), 'CNAME-Wege');
  unique(dnsDelegations.map((row) => row.domain), 'CNAME-Wege');

  const serviceTokens: SyncServiceToken[] = rows(raw.serviceTokens, 'API-Keys').map((row) => {
    const tokenHash = text(row, 'tokenHash', 'API-Key', 64);
    if (!/^[0-9a-f]{64}$/.test(tokenHash)) fail('API-Key: der Hash hat nicht die erwartete Form.');
    return {
      id: text(row, 'id', 'API-Key', 200),
      name: text(row, 'name', 'API-Key', TOKEN_NAME_MAX),
      tokenHash,
      prefix: text(row, 'prefix', 'API-Key', 40),
      description: textOrNull(row, 'description', 'API-Key', TOKEN_DESCRIPTION_MAX),
      createdBy: textOrNull(row, 'createdBy', 'API-Key', 320),
      revokedAt: textOrNull(row, 'revokedAt', 'API-Key', 64),
      scopes: textOrNull(row, 'scopes', 'API-Key', 2000),
      areas: textOrNull(row, 'areas', 'API-Key', 2000),
      allowedIps: textOrNull(row, 'allowedIps', 'API-Key'),
    };
  });
  unique(serviceTokens.map((token) => token.id), 'API-Keys');
  unique(serviceTokens.map((token) => token.tokenHash), 'API-Keys');

  const look = raw.look === undefined || raw.look === null ? null : parseLook(raw.look);
  return {
    ...(look && ('look' in look ? { look: look.look } : { lookProblem: look.problem })),
    accounts: parseAccounts(raw.accounts),
    settings: parseSettings(raw.settings),
    channels,
    dnsZones,
    dnsDelegations,
    serviceTokens,
  };
}
