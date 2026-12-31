/**
 * Die Anbieter für die Anmeldung über OIDC: lesen, anlegen, ändern, entfernen, prüfen. Jede Handlung
 * prüft ihre Eingabe, sperrt auf einem Folgeknoten und schreibt ihre Zeile im Protokoll selbst.
 *
 * Es gibt sie nur mit Sitzung, nicht über API-Key oder MCP: das Client-Secret ist ein Geheimnis, und
 * wer einen Anbieter eintragen kann, lässt darüber herein, wen er will (docs/mcp.md, „Was es bewusst
 * nicht gibt").
 */

import { ApiError } from '../../api';
import { logAudit } from '../../audit';
import { decrypt, encrypt } from '../../crypto';
import { createDocument, deleteDocument, deleteWhere, findDocument, listAll, Query, updateDocument } from '../../db';
import { msg, type Message } from '../../i18n/translate';
import { rateLimit } from '../../rate-limit';
import { getSettings } from '../../settings';
import { assertDataWritable } from '../../sync/role';
import { COLLECTIONS, type IdentityProvider, type UserGroup, type UserIdentity } from '../../types';
import { listGroups, listProviders } from '../groups';
import { requireOwnPassword } from '../own-password';
import { sessionsChanged } from '../session-cache';
import { endSessions, endSessionsOf, passwordHolders } from '../users';
import { checkClient, checkEndpoints, ProviderError } from './protocol';
import { MAX_PROVIDERS, PROVIDER_KIND_INFO, readProviderSettings, validateIssuer, normalizeIssuer, validateProvider, type ProviderSettings } from './rules';
import { returnUrl } from './address';

export interface Actor {
  userId: string;
  userEmail: string;
  ip?: string;
}

/** Was der Browser von einem Anbieter sieht. Vom Secret nur, ob es lesbar ist. */
export interface ProviderView extends ProviderSettings {
  id: string;
  secretReadable: boolean;
  /** Wie viele Benutzer sich darüber angemeldet haben. */
  users: number;
}

function openSecret(provider: Pick<IdentityProvider, 'clientSecret'>): string | null {
  try {
    return decrypt(provider.clientSecret);
  } catch {
    return null;
  }
}

function settingsOf({ name, kind, issuer, clientId, enabled, autoCreate, allowedDomains, allowedGroups, groupsClaim }: IdentityProvider): ProviderSettings {
  return { name, kind, issuer, clientId, enabled, autoCreate, allowedDomains, allowedGroups, groupsClaim };
}

export async function providerViews(): Promise<ProviderView[]> {
  const [providers, identities] = await Promise.all([listProviders(), listAll<UserIdentity>(COLLECTIONS.USER_IDENTITIES)]);
  return providers.map((provider) => ({
    ...settingsOf(provider),
    id: provider.$id,
    secretReadable: openSecret(provider) !== null,
    users: new Set(identities.filter((row) => row.provider === provider.$id).map((row) => row.userId)).size,
  }));
}

async function getProvider(id: string): Promise<IdentityProvider> {
  const provider = await findDocument<IdentityProvider>(COLLECTIONS.IDENTITY_PROVIDERS, id);
  if (!provider) throw new ApiError(msg('Diesen Anbieter gibt es nicht mehr.'), 404);
  return provider;
}

function readSecret(body: Record<string, unknown>): string | null {
  const secret = typeof body.clientSecret === 'string' ? body.clientSecret.trim() : '';
  if (secret.length > 2000) throw new ApiError(msg('Das Client-Secret ist zu lang.'));
  return secret || null;
}

function assertValid(input: ProviderSettings, others: readonly IdentityProvider[]): void {
  const invalid = validateProvider(input);
  if (invalid) throw new ApiError(invalid);
  if (others.some((other) => other.name.toLowerCase() === input.name.toLowerCase())) {
    throw new ApiError(msg('Einen Anbieter mit dem Namen {name} gibt es schon.', { name: input.name }), 409);
  }
}

/** Das eigene Passwort verlangt der Aufrufer. In der Einrichtung ist das Konto eben erst entstanden, dort nicht. */
export async function createProvider(body: Record<string, unknown>, actor: Actor): Promise<string> {
  await assertDataWritable('accounts');
  const input = readProviderSettings(body, null);
  const providers = await listProviders();
  if (providers.length >= MAX_PROVIDERS) throw new ApiError(msg('Mehr als {max} Anbieter gehen nicht.', { max: MAX_PROVIDERS }), 409);
  assertValid(input, providers);
  const secret = readSecret(body);
  if (!secret) throw new ApiError(msg('Das Client-Secret fehlt.'));

  const created = await createDocument<IdentityProvider>(COLLECTIONS.IDENTITY_PROVIDERS, { ...input, clientSecret: encrypt(secret) });
  await logAudit({
    ...actor,
    action: 'identity_provider_created',
    resource: 'identity_provider',
    resourceId: created.$id,
    details: `${input.name} (${PROVIDER_KIND_INFO[input.kind].label}, ${input.issuer}), neue Konten ${input.autoCreate ? 'an' : 'aus'}`,
  });
  return created.$id;
}

const FIELD_NAMES: Record<keyof ProviderSettings, string> = {
  name: 'Name',
  kind: 'Art',
  issuer: 'Adresse',
  clientId: 'Client-ID',
  enabled: 'Eingeschaltet',
  autoCreate: 'Neue Konten',
  allowedDomains: 'Mail-Domains',
  allowedGroups: 'Zugelassene Gruppen',
  groupsClaim: 'Angabe mit den Gruppen',
};

const shown = (value: unknown) => (typeof value === 'boolean' ? (value ? 'an' : 'aus') : Array.isArray(value) ? value.join(', ') || 'keine' : String(value) || 'keine');

/** Wer sich nur darüber anmelden konnte, ist ganz draußen. Wer auch ein Passwort hat, behält nur die Sitzungen damit. */
async function endProviderSessions(providerId: string): Promise<void> {
  const rows = await listAll<UserIdentity>(COLLECTIONS.USER_IDENTITIES, [Query.equal('provider', providerId)]);
  const withPassword = await passwordHolders();
  for (const userId of new Set(rows.map((row) => row.userId))) await (withPassword.has(userId) ? endSessionsOf(userId, providerId) : endSessions(userId));
}

export async function changeProvider(id: string, body: Record<string, unknown>, session: { userId: string }, actor: Actor): Promise<void> {
  await assertDataWritable('accounts');
  const provider = await getProvider(id);
  const before = settingsOf(provider);
  const input = readProviderSettings(body, before);
  assertValid(input, (await listProviders()).filter((other) => other.$id !== id));
  const secret = readSecret(body);

  const moved = input.issuer !== before.issuer;
  // Unter einer anderen Adresse kann jemand anderes dieselben Kennungen vergeben.
  if (moved) await requireOwnPassword(session, body.ownPassword);

  const changed = (Object.keys(FIELD_NAMES) as (keyof ProviderSettings)[]).filter((key) => shown(input[key]) !== shown(before[key]));
  if (changed.length === 0 && !secret) return;
  await updateDocument<IdentityProvider>(COLLECTIONS.IDENTITY_PROVIDERS, id, { ...input, ...(secret ? { clientSecret: encrypt(secret) } : {}) });
  if (moved || (before.enabled && !input.enabled)) await endProviderSessions(id);
  if (moved) await deleteWhere(COLLECTIONS.USER_IDENTITIES, [Query.equal('provider', id)]);
  sessionsChanged();
  await logAudit({
    ...actor,
    action: 'identity_provider_updated',
    resource: 'identity_provider',
    resourceId: id,
    details: [`${input.name}:`, ...changed.map((key) => `${FIELD_NAMES[key]}: ${shown(before[key])} → ${shown(input[key])}`), ...(secret ? ['Client-Secret erneuert'] : [])].join(' '),
  });
}

export async function removeProvider(id: string, actor: Actor): Promise<void> {
  await assertDataWritable('accounts');
  const provider = await getProvider(id);
  await endProviderSessions(id);
  await deleteDocument(COLLECTIONS.IDENTITY_PROVIDERS, id);
  await deleteWhere(COLLECTIONS.USER_IDENTITIES, [Query.equal('provider', id)]);
  for (const group of await listGroups()) {
    const claims = group.claims.filter((claim) => claim.provider !== id);
    if (claims.length < group.claims.length) await updateDocument<UserGroup>(COLLECTIONS.USER_GROUPS, group.$id, { claims });
  }
  sessionsChanged();
  await logAudit({ ...actor, action: 'identity_provider_removed', resource: 'identity_provider', resourceId: id, details: provider.name });
}

/** Ob der Anbieter antwortet und den Client kennt. `null` bei `client`: nicht gefragt oder nicht zu sagen. */
export interface ProviderCheck {
  reachable: boolean;
  client: 'ok' | 'wrong' | null;
  problem: Message | null;
}

/** Der Verbindungstest, auch bevor etwas gespeichert ist. `id`: mit dem gespeicherten Secret. */
export async function checkProvider(body: Record<string, unknown>, userId: string): Promise<ProviderCheck> {
  if (!rateLimit(`oidc-check:${userId}`, 20, 5 * 60 * 1000).success) throw new ApiError(msg('Zu viele Versuche. Bitte warten Sie fünf Minuten.'), 429);
  const issuer = normalizeIssuer(String(body.issuer ?? ''));
  const invalid = validateIssuer(issuer);
  if (invalid) return { reachable: false, client: null, problem: invalid };
  const saved = typeof body.id === 'string' ? await getProvider(body.id) : null;
  // Das gespeicherte Secret geht nur an die gespeicherte Adresse, nie an eine eben eingetippte.
  const secret = readSecret(body) ?? (saved?.issuer === issuer ? openSecret(saved) : null);
  const clientId = String(body.clientId ?? '').trim();
  try {
    await checkEndpoints(issuer);
    const redirect = returnUrl(await getSettings()) ?? 'https://strix.invalid/';
    const client = secret && clientId ? await checkClient({ issuer, clientId, clientSecret: secret }, redirect).catch(() => 'unknown' as const) : 'unknown';
    return { reachable: true, client: client === 'unknown' ? null : client, problem: null };
  } catch (err) {
    if (err instanceof ProviderError) return { reachable: false, client: null, problem: err.detail };
    throw err;
  }
}
