/**
 * Den Datenteil eines Pakets aus der Datenbank lesen
 * (`data.ts` sagt, was dazugehört). Auf dem Hauptknoten zum Packen, auf dem
 * Folgeknoten, um zu sehen, ob seine Daten noch so liegen wie übernommen.
 */

import { listAll } from '../db';
import { readAccountRows } from '../db/account-rows';
import { websiteUsers } from '../auth/roles';
import { getSettings } from '../settings';
import { COLLECTIONS, type DnsZone, type NotificationChannel, type ServiceToken, type TwoFactorConfig } from '../types';
import {
  SYNCED_SETTINGS,
  TOKEN_DESCRIPTION_MAX,
  TOKEN_NAME_MAX,
  dataFingerprint,
  type SyncData,
  type SyncSettingsData,
  type SyncedSettingKey,
} from './data';
import { openKey } from './store';

/** Ohne ein halbes Emoji am Ende: das nähme Postgres auf dem Folgeknoten nicht an. */
function clip(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}

export async function collectData(): Promise<SyncData> {
  const [rows, websiteOnly, twoFactor, settings, channels, zones, tokens] = await Promise.all([
    readAccountRows(),
    websiteUsers(),
    listAll<TwoFactorConfig>(COLLECTIONS.TWO_FACTOR),
    getSettings(),
    listAll<NotificationChannel>(COLLECTIONS.NOTIFICATION_CHANNELS),
    listAll<DnsZone>(COLLECTIONS.DNS_ZONES),
    listAll<ServiceToken>(COLLECTIONS.SERVICE_TOKENS),
  ]);
  const known = new Set(rows.users.map((user) => user.id));

  const synced = Object.fromEntries(SYNCED_SETTINGS.map((key) => [key, settings[key]])) as Pick<
    typeof settings,
    SyncedSettingKey
  >;
  const settingsData: SyncSettingsData = { ...synced, smtpPass: openKey(settings.smtpPass) };

  return {
    accounts: {
      ...rows,
      users: rows.users.map((user) => ({ ...user, role: websiteOnly.has(user.id) ? 'website' : 'admin' })),
      twoFactor: twoFactor
        // Eine Zeile ohne Konto ist ein Rest und kein zweiter Faktor.
        .filter((row) => known.has(row.userId))
        .map((row) => ({
          userId: row.userId,
          secret: openKey(row.secret),
          enabled: row.enabled === true,
          recoveryCodes: Array.isArray(row.recoveryCodes) ? row.recoveryCodes : [],
          recoveryCodesCreatedAt: row.recoveryCodesCreatedAt ?? null,
        })),
    },
    settings: settingsData,
    channels: channels.map((channel) => ({
      id: channel.$id,
      name: channel.name,
      kind: channel.kind,
      enabled: channel.enabled === true,
      events: Array.isArray(channel.events) ? channel.events : [],
      access: openKey(channel.access),
    })),
    dnsZones: zones.map((zone) => ({
      id: zone.$id,
      provider: zone.provider ?? null,
      name: zone.name,
      zoneId: zone.zoneId,
      access: openKey(zone.apiToken),
    })),
    serviceTokens: tokens.map((token) => ({
      id: token.$id,
      name: clip(token.name, TOKEN_NAME_MAX),
      tokenHash: token.tokenHash,
      prefix: token.prefix,
      description: token.description ? clip(token.description, TOKEN_DESCRIPTION_MAX) : null,
      createdBy: token.createdBy ?? null,
      revokedAt: token.revokedAt ?? null,
      scopes: token.scopes ?? null,
      areas: token.areas ?? null,
      allowedIps: token.allowedIps ?? null,
    })),
  };
}

/** Der Fingerabdruck der Daten dieses Knotens. */
export async function localDataFingerprint(): Promise<string> {
  return dataFingerprint(await collectData());
}
