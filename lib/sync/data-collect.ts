/**
 * Den Datenteil eines Pakets aus der Datenbank lesen
 * (`data.ts` sagt, was dazugehört). Auf dem Hauptknoten zum Packen, auf dem
 * Folgeknoten, um zu sehen, ob seine Daten noch so liegen wie übernommen.
 */

import { listAll } from '../db';
import { readAccountRows } from '../db/account-rows';
import { listGroups, listProviders } from '../auth/groups';
import { readGroup, readProviderSettings } from '../auth/oidc/rules';
import { storedRoles } from '../auth/roles';
import { getSettings } from '../settings';
import { COLLECTIONS, type DnsDelegation, type DnsZone, type NotificationChannel, type ServiceToken, type TwoFactorConfig, type UserIdentity } from '../types';
import {
  SYNCED_SETTINGS,
  TOKEN_DESCRIPTION_MAX,
  TOKEN_NAME_MAX,
  dataFingerprint,
  type SyncData,
  type SyncSettingsData,
  type SyncedSettingKey,
} from './data';
import { collectLook } from './look-store';
import { openKey } from './store';

/** Ohne ein halbes Emoji am Ende: das nähme Postgres auf dem Folgeknoten nicht an. */
function clip(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}

export async function collectData(): Promise<SyncData> {
  const [data, look] = await Promise.all([collectRows(), collectLook()]);
  return { ...data, look };
}

async function collectRows(): Promise<SyncData> {
  const [rows, roles, twoFactor, settings, channels, zones, delegations, tokens, providers, identities, groups] = await Promise.all([
    readAccountRows(),
    storedRoles(),
    listAll<TwoFactorConfig>(COLLECTIONS.TWO_FACTOR),
    getSettings(),
    listAll<NotificationChannel>(COLLECTIONS.NOTIFICATION_CHANNELS),
    listAll<DnsZone>(COLLECTIONS.DNS_ZONES),
    listAll<DnsDelegation>(COLLECTIONS.DNS_DELEGATIONS),
    listAll<ServiceToken>(COLLECTIONS.SERVICE_TOKENS),
    listProviders(),
    listAll<UserIdentity>(COLLECTIONS.USER_IDENTITIES),
    listGroups(),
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
      users: rows.users.map((user) => {
        const { role, blocked, mark } = roles.get(user.id) ?? { role: 'all' as const, blocked: false, mark: null };
        return { ...user, role, blocked, ...(mark ? { blockMark: mark } : {}) };
      }),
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
      providers: providers.map((provider) => ({ id: provider.$id, settings: readProviderSettings({ ...provider }, null), clientSecret: openKey(provider.clientSecret) })),
      // Wann sich jemand zuletzt angemeldet hat, führt jeder Knoten selbst.
      identities: identities
        .filter((row) => known.has(row.userId) && providers.some((provider) => provider.$id === row.provider))
        .map(({ $id, provider, userId, subject, email, groups: named }) => ({ id: $id, provider, userId, subject, email, groups: named })),
      groups: groups.map((group) => ({ id: group.$id, group: readGroup({ ...group }, null) })),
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
    dnsDelegations: delegations.map(({ $id, domain, kind, target, server, access }) => ({
      id: $id,
      domain,
      kind,
      target,
      server,
      access: openKey(access),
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
  return dataFingerprint(await collectRows());
}
