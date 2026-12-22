/**
 * Die Kanäle neben der Mail (Slack, Mattermost, Discord, Teams, Telegram,
 * allgemeiner Webhook): lesen, anlegen, ändern, entfernen, testen. Jede
 * Handlung prüft ihre Eingabe, sperrt auf einem Folgeknoten und schreibt ihre
 * Zeile im Protokoll selbst.
 *
 * Es gibt sie nur mit Sitzung, nicht über API-Key oder MCP: der Zugang ist ein
 * Geheimnis, und wer einen Kanal anlegen kann, bekommt ab dann die Meldungen
 * (docs/mcp.md, „Was es bewusst nicht gibt").
 *
 * Verschickt wird in `channel-delivery.ts`.
 */

import { ApiError } from '../api';
import { logAudit } from '../audit';
import { decrypt, encrypt } from '../crypto';
import { createDocument, deleteDocument, getDocument, listAll, NotFoundError, updateDocument } from '../db';
import { msg } from '../i18n/translate';
import { rateLimit } from '../rate-limit';
import { assertDataWritable } from '../sync/role';
import {
  CHANNEL_KINDS,
  COLLECTIONS,
  NOTIFICATION_EVENT_TYPES,
  type ChannelDelivery,
  type ChannelKind,
  type NotificationChannel,
  type NotificationEventType,
} from '../types';
import { mergeAccess, parseAccess, type ChannelAccess } from './channel-access';
import { channelKindInfo, MAX_CHANNEL_NAME, MAX_CHANNELS } from './channel-kinds';
import { deliverTest } from './channel-delivery';
import { clearChannelDelivery, readChannelDelivery } from './state';

export interface ChannelActor {
  userId: string;
  userEmail: string;
  ip?: string;
}

/** Der Zugang im Klartext, oder `null`, wenn er sich mit dem Schlüssel dieses Knotens nicht lesen lässt. */
export function accessOf(channel: Pick<NotificationChannel, 'access'>): ChannelAccess | null {
  if (!channel.access) return null;
  try {
    return parseAccess(decrypt(channel.access));
  } catch {
    return null;
  }
}

export function sealAccess(access: ChannelAccess): string {
  return encrypt(JSON.stringify(access));
}

export async function listChannels(): Promise<NotificationChannel[]> {
  const rows = await listAll<NotificationChannel>(COLLECTIONS.NOTIFICATION_CHANNELS);
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'de') || a.$id.localeCompare(b.$id));
}

/** Was der Browser von einem Kanal sieht. Vom Zugang nur, ob er lesbar ist. */
export interface ChannelView {
  id: string;
  name: string;
  kind: ChannelKind;
  enabled: boolean;
  events: NotificationEventType[];
  accessReadable: boolean;
  /** `null`: noch kein Versuch, oder der Stand war nicht zu lesen. */
  last: Pick<ChannelDelivery, 'at' | 'ok' | 'kind' | 'sentAt' | 'error'> | null;
}

async function viewOf(channel: NotificationChannel): Promise<ChannelView> {
  const last = await readChannelDelivery(channel.$id).catch(() => null);
  return {
    id: channel.$id,
    name: channel.name,
    kind: channel.kind,
    enabled: channel.enabled,
    events: channel.events,
    accessReadable: accessOf(channel) !== null,
    last: last ? { at: last.at, ok: last.ok, kind: last.kind, sentAt: last.sentAt, error: last.error } : null,
  };
}

export async function channelViews(): Promise<ChannelView[]> {
  return Promise.all((await listChannels()).map(viewOf));
}

/* ── Prüfen, was hereinkommt ── */

export function readChannelKind(value: unknown): ChannelKind {
  if (typeof value !== 'string' || !(CHANNEL_KINDS as readonly string[]).includes(value)) {
    throw new ApiError(msg('Diese Art von Kanal gibt es nicht.'));
  }
  return value as ChannelKind;
}

export function readChannelName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name === '') throw new ApiError(msg('Der Kanal braucht einen Namen.'));
  if (name.length > MAX_CHANNEL_NAME || /\p{Cc}/u.test(name)) {
    throw new ApiError(msg('Der Name des Kanals hat höchstens {max} Zeichen, in einer Zeile.', { max: MAX_CHANNEL_NAME }));
  }
  return name;
}

/** In der Reihenfolge von `NOTIFICATION_EVENT_TYPES`, ohne Doppelte. */
export function readChannelEvents(value: unknown): NotificationEventType[] {
  if (!Array.isArray(value)) throw new ApiError(msg('Die Ereignisse eines Kanals sind eine Liste.'));
  for (const type of value) {
    if (!(NOTIFICATION_EVENT_TYPES as readonly unknown[]).includes(type)) {
      throw new ApiError(msg('Das Ereignis „{type}“ gibt es nicht.', { type: String(type).slice(0, 60) }));
    }
  }
  if (value.length === 0) throw new ApiError(msg('Wählen Sie mindestens ein Ereignis.'));
  return NOTIFICATION_EVENT_TYPES.filter((type) => value.includes(type));
}

function readEnabled(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new ApiError(msg('Der Schalter eines Kanals kennt nur an und aus.'));
  return value;
}

export function readAccess(kind: ChannelKind, current: ChannelAccess | null, input: unknown): ChannelAccess {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ApiError(msg('{field} ist ein Objekt.', { field: 'access' }));
  }
  const merged = mergeAccess(kind, current, input as Record<string, unknown>);
  if ('error' in merged) throw new ApiError(merged.error);
  return merged.access;
}

function assertNameFree(name: string, channels: readonly NotificationChannel[], ownId?: string): void {
  const wanted = name.toLowerCase();
  if (channels.some((channel) => channel.$id !== ownId && channel.name.toLowerCase() === wanted)) {
    throw new ApiError(msg('Einen Kanal mit dem Namen {name} gibt es schon.', { name }), 409);
  }
}

export async function getChannel(id: string): Promise<NotificationChannel> {
  try {
    return await getDocument<NotificationChannel>(COLLECTIONS.NOTIFICATION_CHANNELS, id);
  } catch (err) {
    if (err instanceof NotFoundError) throw new ApiError(msg('Diesen Kanal gibt es nicht mehr.'), 404);
    throw err;
  }
}

/** Für das Protokoll. Die Art steht dabei, der Zugang nie. */
function nameOf(channel: Pick<NotificationChannel, 'name' | 'kind'>): string {
  return `Kanal „${channel.name}“ (${channelKindInfo(channel.kind).label})`;
}

/* ── Handlungen ── */

export async function createChannel(body: Record<string, unknown>, actor: ChannelActor): Promise<ChannelView> {
  await assertDataWritable('settings');
  const kind = readChannelKind(body.kind);
  const data = {
    name: readChannelName(body.name),
    kind,
    enabled: body.enabled === undefined ? true : readEnabled(body.enabled),
    events: readChannelEvents(body.events),
    access: sealAccess(readAccess(kind, null, body.access)),
  };
  const channels = await listChannels();
  if (channels.length >= MAX_CHANNELS) throw new ApiError(msg('Mehr als {max} Kanäle gehen nicht.', { max: MAX_CHANNELS }), 409);
  assertNameFree(data.name, channels);

  const created = await createDocument<NotificationChannel>(COLLECTIONS.NOTIFICATION_CHANNELS, data);
  await logAudit({
    ...actor,
    action: 'notification_channel_created',
    resource: 'notification_channel',
    resourceId: created.$id,
    details: `${nameOf(data)}, ${data.enabled ? 'an' : 'aus'}, Ereignisse: ${data.events.join(', ')}`,
  });
  return viewOf(created);
}

/** Teil-Patch: was fehlt, bleibt. Leere Felder in `access` behalten den gespeicherten Wert. */
export async function changeChannel(id: string, body: Record<string, unknown>, actor: ChannelActor): Promise<ChannelView> {
  await assertDataWritable('settings');
  const before = await getChannel(id);
  const patch: Partial<NotificationChannel> = {};
  const changes: string[] = [];

  if (body.name !== undefined) {
    const name = readChannelName(body.name);
    if (name !== before.name) {
      assertNameFree(name, await listChannels(), id);
      patch.name = name;
      changes.push(`Name: ${before.name} → ${name}`);
    }
  }
  if (body.enabled !== undefined) {
    const enabled = readEnabled(body.enabled);
    if (enabled !== before.enabled) {
      patch.enabled = enabled;
      changes.push(enabled ? 'eingeschaltet' : 'ausgeschaltet');
    }
  }
  if (body.events !== undefined) {
    const events = readChannelEvents(body.events);
    const added = events.filter((type) => !before.events.includes(type));
    const removed = before.events.filter((type) => !events.includes(type));
    if (added.length + removed.length > 0) {
      patch.events = events;
      changes.push(`Ereignisse: ${[...added.map((type) => `${type} an`), ...removed.map((type) => `${type} aus`)].join(', ')}`);
    }
  }
  if (body.access !== undefined) {
    const current = accessOf(before);
    const access = readAccess(before.kind, current, body.access);
    if (JSON.stringify(access) !== JSON.stringify(current)) {
      patch.access = sealAccess(access);
      changes.push('Zugang ausgetauscht');
    }
  }

  if (changes.length === 0) return viewOf(before);
  const after = await updateDocument<NotificationChannel>(COLLECTIONS.NOTIFICATION_CHANNELS, id, patch);
  // Mit einem neuen Zugang sagt der alte Fehler nichts mehr.
  if (patch.access) await clearChannelDelivery(id);
  await logAudit({
    ...actor,
    action: 'notification_channel_updated',
    resource: 'notification_channel',
    resourceId: id,
    details: `${nameOf(before)}: ${changes.join('; ')}`,
  });
  return viewOf(after);
}

export async function removeChannel(id: string, actor: ChannelActor): Promise<{ id: string }> {
  await assertDataWritable('settings');
  const channel = await getChannel(id);
  await deleteDocument(COLLECTIONS.NOTIFICATION_CHANNELS, id);
  await clearChannelDelivery(id);
  await logAudit({
    ...actor,
    action: 'notification_channel_deleted',
    resource: 'notification_channel',
    resourceId: id,
    details: nameOf(channel),
  });
  return { id };
}

const TEST_LIMIT = 10;
const TEST_WINDOW_MS = 10 * 60 * 1000;

export interface ChannelTestResult {
  sent: boolean;
  /** Warum nicht. Status und Grund, nie die Adresse. */
  error: ChannelDelivery['error'];
}

/**
 * Eine Testnachricht über den gespeicherten Zugang, eingeschaltet oder nicht.
 * Lehnt der Dienst ab, ist das kein Fehler: die Antwort nennt den Grund. Auf
 * einem Folgeknoten erlaubt, sie ändert dort nichts, was abgeglichen wird.
 */
export async function testChannel(id: string, actor: ChannelActor): Promise<ChannelTestResult> {
  const channel = await getChannel(id);
  const limit = rateLimit(`channel-test:${actor.userId}`, TEST_LIMIT, TEST_WINDOW_MS);
  if (!limit.success) {
    throw new ApiError(
      msg('Zu viele Testnachrichten. Der nächste Versuch geht in {minutes} Minuten.', {
        minutes: Math.ceil((limit.retryAfter ?? 60) / 60),
      }),
      429
    );
  }
  const failure = await deliverTest(channel);
  await logAudit({
    ...actor,
    action: failure ? 'notification_channel_test_failed' : 'notification_channel_test_sent',
    resource: 'notification_channel',
    resourceId: id,
    details: failure ? `${nameOf(channel)}: ${failure.message}` : nameOf(channel),
  });
  return { sent: failure === null, error: failure?.detail ?? null };
}
