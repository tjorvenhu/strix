/**
 * Den Datenteil eines Pakets auf einem Folgeknoten einsetzen: Einstellungen,
 * Kanäle der Benachrichtigungen, Konten, DNS-Zonen, API-Keys und Aussehen
 * (`data.ts`).
 *
 * ── Ein Abbild, kein Zusammenführen ──
 *
 * Wie bei den Dateien: was der Hauptknoten nicht nennt, gibt es hier danach
 * nicht mehr. Das gilt auch für die Konten. Wer am Folgeknoten angemeldet war
 * und dessen Konto der Hauptknoten nicht kennt, ist nach dem ersten Abgleich
 * abgemeldet und meldet sich mit einem Konto des Hauptknotens neu an.
 *
 * ── Jeder Teil für sich ──
 *
 * Scheitert ein Teil, laufen die übrigen trotzdem: eine Zone mit unlesbarem
 * Zugang soll nicht verhindern, dass ein gesperrtes Konto gesperrt wird. Der
 * Lauf gilt dann als gescheitert, und der Hauptknoten schickt bei der nächsten
 * Prüfung erneut.
 *
 * ── Nur schreiben, was abweicht ──
 *
 * Ein Abgleich überträgt immer alles. Eine Zeile, die schon so dasteht, wird
 * nicht angefasst: sonst bekäme jedes Geheimnis bei jedem Abgleich ein neues
 * Chiffrat und jede Zeile einen neuen Zeitstempel.
 */

import { createDocument, deleteDocument, listAll, updateDocument } from '../db';
import { replaceAccountRows } from '../db/account-rows';
import { clearRole, storedRoles, writeRole } from '../auth/roles';
import { encrypt } from '../crypto';
import { msgid } from '../i18n/translate';
import { getSettings, settingsPatch, type SettingsInput } from '../settings';
import { recordSteps } from './apply-core';
import {
  COLLECTIONS,
  NOTIFICATION_EVENT_TYPES,
  SETTINGS_ID,
  type DnsDelegation,
  type DnsZone,
  type NotificationChannel,
  type NotificationEventType,
  type ServiceToken,
  type Settings,
  type TwoFactorConfig,
  type IdentityProvider,
  type UserGroup,
  type UserIdentity,
} from '../types';
import { parseAccess } from '../notifications/channel-access';
import { readAccess, readChannelKind, readChannelName } from '../notifications/channels';
import { clearChannelDelivery } from '../notifications/state';
import { localDataFingerprint } from './data-collect';
import { canonical, type SyncChannel, type SyncData, type SyncDnsDelegation, type SyncDnsZone, type SyncServiceToken, type SyncTwoFactor } from './data';
import { applyLook, localLookFingerprint } from './look-store';
import { openKey } from './store';
import type { SyncStep } from './types';

/** Ein Geheimnis für die Datenbank dieses Knotens. Eines, das der Hauptknoten nicht lesen konnte, bleibt hier ebenso unlesbar. */
function seal(plain: string | null): string {
  return plain === null ? '' : encrypt(plain);
}

function count(n: number, one: string, many: string): string {
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

/** Was ein Teil ergab: der Satz für den Lauf, und ob sich hier etwas geändert hat. */
interface PartResult {
  detail: string;
  changed: boolean;
}

async function applySettings(data: SyncData['settings']): Promise<PartResult> {
  const current = await getSettings();
  const { smtpPass, notifyEvents, ...fields } = data;
  const input: SettingsInput = {
    ...fields,
    // Ein Ereignis, das nur die Fassung des Hauptknotens kennt, hat hier keinen Schalter.
    notifyEvents: Object.fromEntries(
      Object.entries(notifyEvents).filter(([type]) => (NOTIFICATION_EVENT_TYPES as readonly string[]).includes(type))
    ) as Partial<Record<NotificationEventType, boolean>>,
  };
  if (smtpPass !== openKey(current.smtpPass)) input.smtpPass = smtpPass;

  // Dieselbe Prüfung wie für eine Eingabe in der Oberfläche: dem Paket wird nicht getraut.
  const patch = settingsPatch(input, current, encrypt) as Partial<Settings>;
  const changed = (Object.keys(patch) as (keyof Settings)[]).filter((key) => canonical(patch[key]) !== canonical(current[key]));
  if (changed.length === 0) return { detail: 'unverändert', changed: false };
  // Nicht über `updateSettings`: das löschte beim Wechsel der Adresse alle
  // Passkeys, und die kommen im selben Paket vom Hauptknoten.
  await updateDocument<Settings>(COLLECTIONS.SETTINGS, SETTINGS_ID, Object.fromEntries(changed.map((key) => [key, patch[key]])));
  return { detail: `${count(changed.length, 'Einstellung', 'Einstellungen')} geändert`, changed: true };
}

/**
 * Die zweiten Faktoren anlegen und ändern. Gibt zurück, wie viele das waren, und
 * die Zeilen, die danach wegmüssen.
 */
async function applyTwoFactor(wanted: readonly SyncTwoFactor[]): Promise<{ changes: number; surplus: string[] }> {
  const local = await listAll<TwoFactorConfig>(COLLECTIONS.TWO_FACTOR);
  const byUser = new Map(wanted.map((row) => [row.userId, row]));
  const seen = new Set<string>();
  const surplus: string[] = [];
  let changes = 0;

  for (const row of local) {
    const want = byUser.get(row.userId);
    if (!want || seen.has(row.userId)) {
      surplus.push(row.$id);
      continue;
    }
    seen.add(row.userId);
    const sameSecret = openKey(row.secret) === want.secret;
    const same =
      sameSecret &&
      row.enabled === want.enabled &&
      canonical([...(row.recoveryCodes ?? [])].sort()) === canonical([...want.recoveryCodes].sort()) &&
      (row.recoveryCodesCreatedAt ?? null) === want.recoveryCodesCreatedAt;
    if (same) continue;
    await updateDocument<TwoFactorConfig>(COLLECTIONS.TWO_FACTOR, row.$id, {
      ...(sameSecret ? {} : { secret: seal(want.secret), lastTotpStep: null }),
      enabled: want.enabled,
      recoveryCodes: want.recoveryCodes,
      recoveryCodesCreatedAt: want.recoveryCodesCreatedAt,
    });
    changes++;
  }
  for (const want of wanted) {
    if (seen.has(want.userId)) continue;
    await createDocument<TwoFactorConfig>(COLLECTIONS.TWO_FACTOR, {
      userId: want.userId,
      secret: seal(want.secret),
      enabled: want.enabled,
      recoveryCodes: want.recoveryCodes,
      recoveryCodesCreatedAt: want.recoveryCodesCreatedAt,
      lastTotpStep: null,
    });
    changes++;
  }
  return { changes, surplus };
}

/**
 * Eine Sammlung so aussehen lassen wie auf dem Hauptknoten: Überzähliges weg, Neues an, Geändertes nach.
 * `keep`: was dieser Knoten an einer neuen Zeile selbst ergänzt. Liefert, was sich geändert hat.
 */
async function replaceRows<T>(collection: string, wanted: ReadonlyMap<string, Partial<T>>, same: (row: T, want: Partial<T>) => boolean, keep: Partial<T> = {}): Promise<number> {
  const local = await listAll<T>(collection);
  let changes = 0;
  for (const row of local) {
    if (wanted.has(row.$id)) continue;
    await deleteDocument(collection, row.$id);
    changes++;
  }
  const kept = new Map(local.map((row) => [row.$id, row]));
  for (const [id, want] of wanted) {
    const row = kept.get(id);
    if (row && same(row, want)) continue;
    if (row) await updateDocument<T>(collection, id, want);
    else await createDocument<T>(collection, { ...keep, ...want }, id);
    changes++;
  }
  return changes;
}

const matches = <T,>(row: T, want: Partial<T>) => (Object.keys(want) as (keyof T)[]).every((key) => canonical(row[key]) === canonical(want[key]));

/** Anbieter, Benutzergruppen und die Verbindungen der Konten. Nach den Konten: sie zeigen auf sie. */
async function applyIdentities({ providers, identities, groups }: SyncData['accounts']): Promise<string[]> {
  const parts: string[] = [];
  const changed = {
    providers: await replaceRows<IdentityProvider>(
      COLLECTIONS.IDENTITY_PROVIDERS,
      new Map(providers.map((row) => [row.id, { ...row.settings, clientSecret: seal(row.clientSecret) ?? '' }])),
      // Verschlüsselt sieht dasselbe Secret jedes Mal anders aus.
      (row, { clientSecret, ...want }) => matches<IdentityProvider>(row, want) && openKey(row.clientSecret) === openKey(clientSecret ?? null)
    ),
    groups: await replaceRows<UserGroup>(COLLECTIONS.USER_GROUPS, new Map(groups.map((row) => [row.id, row.group])), matches),
    identities: await replaceRows<UserIdentity>(COLLECTIONS.USER_IDENTITIES, new Map(identities.map(({ id, ...row }) => [id, row])), matches, { lastLoginAt: new Date(0).toISOString() }),
  };
  if (changed.providers > 0) parts.push(`${count(changed.providers, 'Anbieter', 'Anbieter')} geändert`);
  if (changed.groups > 0) parts.push(`${count(changed.groups, 'Benutzergruppe', 'Benutzergruppen')} geändert`);
  if (changed.identities > 0) parts.push(`${count(changed.identities, 'Verbindung', 'Verbindungen')} zu Anbietern geändert`);
  return parts;
}

async function applyAccounts(accounts: SyncData['accounts']): Promise<PartResult> {
  // Die Einschränkungen zuerst, die Aufhebungen zuletzt: dazwischen darf kein Konto mehr dürfen,
  // als es hier wie dort darf.
  const wanted = new Map(accounts.users.filter((user) => user.role !== 'all' || user.blocked || user.blockMark).map(({ id, role, blocked, blockMark }) => [id, { role, blocked, mark: blockMark ?? null }]));
  const before = await storedRoles();
  const lifted = ({ role, blocked }: { role: string; blocked: boolean }) => role === 'all' && !blocked;
  for (const [id, own] of wanted) if (!lifted(own)) await writeRole(id, own, own.mark);
  // Vor den Konten, überzählige danach: ein Konto mit Passwort soll nie ohne den zweiten
  // Faktor dastehen, den es auf dem Hauptknoten hat, auch nicht, wenn hier etwas scheitert.
  const { changes, surplus } = await applyTwoFactor(accounts.twoFactor);
  const change = await replaceAccountRows(accounts);
  for (const [id, own] of wanted) if (lifted(own)) await writeRole(id, own, own.mark);
  for (const id of before.keys()) if (!wanted.has(id)) await clearRole(id);
  const roles = accounts.users.filter((user) => !change.added.includes(user.id) && canonical(before.get(user.id)) !== canonical(wanted.get(user.id))).length;
  for (const id of surplus) await deleteDocument(COLLECTIONS.TWO_FACTOR, id);
  const twoFactor = changes + surplus.length;
  for (const userId of change.removed) await deleteDocument(COLLECTIONS.USER_STATE, userId).catch(() => undefined);
  const parts = [count(accounts.users.length, 'Konto', 'Konten')];
  if (change.added.length > 0) parts.push(`${change.added.length} neu`);
  if (change.removed.length > 0) parts.push(`${change.removed.length} entfernt`);
  if (change.passwordChanged.length > 0) parts.push(`${count(change.passwordChanged.length, 'Passwort', 'Passwörter')} geändert`);
  if (roles > 0) parts.push(`${count(roles, 'Rolle', 'Rollen')} geändert`);
  if (twoFactor > 0) parts.push(`${count(twoFactor, 'zweiter Faktor', 'zweite Faktoren')} geändert`);
  parts.push(...(await applyIdentities(accounts)));
  return { detail: parts.join(', '), changed: parts.length > 1 };
}

/**
 * Dieselben Prüfungen wie für eine Eingabe in der Oberfläche: dem Paket wird
 * nicht getraut. Ein Ereignis, das nur die Fassung des Hauptknotens kennt,
 * fällt weg wie bei den Schaltern der Mail.
 */
function checkedChannel(channel: SyncChannel): Pick<NotificationChannel, 'name' | 'kind' | 'enabled' | 'events'> & { access: string | null } {
  const kind = readChannelKind(channel.kind);
  let access: string | null = null;
  if (channel.access !== null) {
    readAccess(kind, null, parseAccess(channel.access));
    access = channel.access;
  }
  return {
    name: readChannelName(channel.name),
    kind,
    enabled: channel.enabled,
    events: NOTIFICATION_EVENT_TYPES.filter((type) => channel.events.includes(type)),
    access,
  };
}

async function applyChannels(wanted: readonly SyncChannel[]): Promise<PartResult> {
  const checked = new Map(wanted.map((channel) => [channel.id, checkedChannel(channel)]));
  const local = new Map((await listAll<NotificationChannel>(COLLECTIONS.NOTIFICATION_CHANNELS)).map((row) => [row.$id, row]));
  let changes = 0;
  for (const id of local.keys()) {
    if (checked.has(id)) continue;
    await deleteDocument(COLLECTIONS.NOTIFICATION_CHANNELS, id);
    await clearChannelDelivery(id);
    changes++;
  }
  for (const [id, { access, ...fields }] of checked) {
    const row = local.get(id);
    if (!row) {
      await createDocument<NotificationChannel>(COLLECTIONS.NOTIFICATION_CHANNELS, { ...fields, access: seal(access) }, id);
      changes++;
      continue;
    }
    const sameAccess = openKey(row.access) === access;
    const { name, kind, enabled, events } = row;
    if (sameAccess && canonical({ name, kind, enabled, events }) === canonical(fields)) continue;
    await updateDocument<NotificationChannel>(COLLECTIONS.NOTIFICATION_CHANNELS, id, {
      ...fields,
      ...(sameAccess ? {} : { access: seal(access) }),
    });
    // Mit einem neuen Zugang sagt der alte Zustand des Kanals nichts mehr.
    if (!sameAccess) await clearChannelDelivery(id);
    changes++;
  }
  const channels = count(wanted.length, 'Kanal', 'Kanäle');
  return { detail: changes === 0 ? `${channels}, unverändert` : `${channels}, ${changes} geändert`, changed: changes > 0 };
}

async function applyZones(wanted: readonly SyncDnsZone[]): Promise<PartResult> {
  const local = await listAll<DnsZone>(COLLECTIONS.DNS_ZONES);
  const byId = new Map(wanted.map((zone) => [zone.id, zone]));
  let changes = 0;
  // Erst entfernen: eine Domain steht nur einmal da, auch wenn ihre Zeile hier eine andere Kennung trug.
  for (const row of local) {
    if (byId.has(row.$id)) continue;
    await deleteDocument(COLLECTIONS.DNS_ZONES, row.$id);
    changes++;
  }
  const kept = new Map(local.filter((row) => byId.has(row.$id)).map((row) => [row.$id, row]));
  for (const zone of wanted) {
    const row = kept.get(zone.id);
    const provider = (zone.provider ?? undefined) as DnsZone['provider'];
    if (!row) {
      await createDocument<DnsZone>(
        COLLECTIONS.DNS_ZONES,
        { ...(provider ? { provider } : {}), name: zone.name, zoneId: zone.zoneId, apiToken: seal(zone.access), status: 'ok', lastCheckedAt: null, lastError: null },
        zone.id
      );
      changes++;
      continue;
    }
    const sameAccess = openKey(row.apiToken) === zone.access;
    if (sameAccess && (row.provider ?? null) === zone.provider && row.name === zone.name && row.zoneId === zone.zoneId) continue;
    await updateDocument<DnsZone>(COLLECTIONS.DNS_ZONES, row.$id, {
      ...(provider ? { provider } : {}),
      name: zone.name,
      zoneId: zone.zoneId,
      // Mit einem neuen Zugang sagt der alte Zustand der Zone nichts mehr.
      ...(sameAccess ? {} : { apiToken: seal(zone.access), status: 'ok', lastCheckedAt: null, lastError: null }),
    });
    changes++;
  }
  const zones = count(wanted.length, 'Zone', 'Zonen');
  return { detail: changes === 0 ? `${zones}, unverändert` : `${zones}, ${changes} geändert`, changed: changes > 0 };
}

async function applyDelegations(wanted: readonly SyncDnsDelegation[]): Promise<PartResult> {
  const changes = await replaceRows<DnsDelegation>(
    COLLECTIONS.DNS_DELEGATIONS,
    new Map(wanted.map(({ id, access, ...row }) => [id, { ...row, access: access === null ? null : seal(access) }])),
    // Verschlüsselt sieht derselbe Zugang jedes Mal anders aus.
    (row, { access, ...want }) => matches<DnsDelegation>(row, want) && openKey(row.access) === openKey(access ?? null)
  );
  const paths = count(wanted.length, 'CNAME-Weg', 'CNAME-Wege');
  return { detail: changes === 0 ? `${paths}, unverändert` : `${paths}, ${changes} geändert`, changed: changes > 0 };
}

const TOKEN_FIELDS = ['name', 'tokenHash', 'prefix', 'description', 'createdBy', 'revokedAt', 'scopes', 'areas', 'allowedIps'] as const;

async function applyTokens(wanted: readonly SyncServiceToken[]): Promise<PartResult> {
  const changes = await replaceRows<ServiceToken>(
    COLLECTIONS.SERVICE_TOKENS,
    new Map(wanted.map((token) => [token.id, Object.fromEntries(TOKEN_FIELDS.map((field) => [field, token[field]])) as Partial<ServiceToken>])),
    matches,
    // Wann und von wo ein Key benutzt wurde, zählt jeder Knoten selbst.
    { lastUsedAt: null, lastUsedIp: null }
  );
  const keys = count(wanted.length, 'API-Key', 'API-Keys');
  return { detail: changes === 0 ? `${keys}, unverändert` : `${keys}, ${changes} geändert`, changed: changes > 0 };
}

async function applyLookPart({ look, lookProblem }: SyncData): Promise<PartResult> {
  if (!look) throw new Error(lookProblem);
  const changes = await applyLook(look);
  return { detail: changes === 0 ? 'unverändert' : `${changes} von 2 Teilen geändert`, changed: changes > 0 };
}

export interface DataApplyResult {
  /** Ob jeder Teil übernommen ist. */
  ok: boolean;
  steps: SyncStep[];
  /**
   * Was sich hier geändert hat, je Teil ein Satz. Für das Protokoll: ein Konto,
   * das der Abgleich angelegt oder entfernt hat, soll dort nachzulesen sein.
   */
  changes: string[];
  /** Fingerabdruck der Daten hier nach dem Lauf. `null`, wenn er nicht zu lesen war. */
  localFingerprint: string | null;
  /** Dasselbe für das Aussehen. `null` auch, wenn keines kam. */
  localLookFingerprint: string | null;
}

export async function applyData(data: SyncData, onStep?: (step: SyncStep) => void | Promise<void>): Promise<DataApplyResult> {
  const { steps, push } = recordSteps(onStep);
  const changes: string[] = [];
  const part = async (name: string, done: string, failed: string, work: () => Promise<PartResult>): Promise<boolean> => {
    try {
      const result = await work();
      if (result.changed) changes.push(`${name}: ${result.detail}`);
      await push(done, true, result.detail);
      return true;
    } catch (err) {
      await push(failed, false, err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  // Die Einstellungen zuerst: an der Adresse von Strix hängen die Passkeys der Konten.
  const results = [
    await part('Einstellungen', msgid('Einstellungen übernommen'), msgid('Einstellungen übernehmen'), () => applySettings(data.settings)),
    await part('Kanäle', msgid('Kanäle übernommen'), msgid('Kanäle übernehmen'), () => applyChannels(data.channels)),
    await part('Konten', msgid('Konten übernommen'), msgid('Konten übernehmen'), () => applyAccounts(data.accounts)),
    await part('DNS-Zonen', msgid('DNS-Zonen übernommen'), msgid('DNS-Zonen übernehmen'), () => applyZones(data.dnsZones)),
    await part('CNAME-Wege', msgid('CNAME-Wege übernommen'), msgid('CNAME-Wege übernehmen'), () => applyDelegations(data.dnsDelegations)),
    await part('API-Keys', msgid('API-Keys übernommen'), msgid('API-Keys übernehmen'), () => applyTokens(data.serviceTokens)),
    // Ohne diesen Teil im Paket bleibt, was dieser Knoten selbst hat.
    ...(data.look || data.lookProblem
      ? [await part('Aussehen', msgid('Aussehen übernommen'), msgid('Aussehen übernehmen'), () => applyLookPart(data))]
      : []),
  ];

  return {
    ok: results.every(Boolean),
    steps,
    changes,
    localFingerprint: await localDataFingerprint().catch(() => null),
    localLookFingerprint: data.look ? await localLookFingerprint().catch(() => null) : null,
  };
}
