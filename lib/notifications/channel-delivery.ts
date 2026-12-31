/**
 * Ein Ereignis an die Kanäle verschicken, die es haben wollen.
 *
 * Jeder Kanal für sich und alle zugleich: ein Dienst, der nicht antwortet, hält
 * weder die Mail noch die anderen Kanäle auf. Auch die Dämpfung gilt je Kanal:
 * kam eine Meldung bei Slack an und bei Telegram nicht, versucht es Strix nur
 * bei Telegram noch einmal. Die Regeln sind die der Mail (`events.ts`).
 *
 * Nichts hier wirft. Der Ausgang steht am Kanal (`state.ts`) und ein Fehler
 * dazu im Log des Containers, mit dem Namen des Kanals, nie mit seiner Adresse.
 */

import { decrypt } from '../crypto';
import { listAll } from '../db';
import { localServer } from '../helpers';
import { msg } from '../i18n/translate';
import { getSettings, publicOrigin } from '../settings';
import { COLLECTIONS, type NotificationChannel, type Settings } from '../types';
import { parseAccess, type ChannelAccess } from './channel-access';
import { channelRequest } from './channel-format';
import { channelMessage, channelTestMessage, type ChannelMessage, type ChannelMessageContext } from './channel-message';
import { ChannelError, sendChannelRequest } from './channel-transport';
import { REPEAT_AFTER_MS, eventSubject, repeatAfterMs, type NotificationEvent } from './events';
import { RETRY_PAUSE_MS, blockedUntil } from './memory';
import { readState, recordChannelDelivery, recordSent, resolveState } from './state';

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function context(settings: Settings, now: Date): ChannelMessageContext {
  return { nodeName: localServer().name, publicUrl: publicOrigin(settings), locale: settings.mailLocale, now };
}

function open(channel: NotificationChannel): ChannelAccess {
  let access: ChannelAccess | null = null;
  try {
    access = channel.access ? parseAccess(decrypt(channel.access)) : null;
  } catch {
    // Unten, mit einer Meldung, die sagt, was zu tun ist.
  }
  if (!access) throw new ChannelError(msg('Der gespeicherte Zugang ist nicht lesbar. Bitte neu eintragen.'));
  return access;
}

/** Schickt ab und hält den Ausgang am Kanal fest. `null`: angekommen. */
async function deliver(channel: NotificationChannel, message: ChannelMessage): Promise<ChannelError | null> {
  let failure: ChannelError | null = null;
  try {
    await sendChannelRequest(channelRequest(channel.kind, open(channel), message, Date.now()));
  } catch (err) {
    // Etwas anderes als `ChannelError` ist ein Fehler im Code. Sein Text könnte den Zugang nennen und bleibt hier.
    failure = err instanceof ChannelError ? err : new ChannelError(msg('Die Nachricht ließ sich nicht erstellen.'));
  }
  await recordChannelDelivery(channel.$id, {
    at: new Date().toISOString(),
    ok: failure === null,
    kind: message.event,
    error: failure?.detail ?? null,
  }).catch((err) => console.error(`[notify] Der Stand des Kanals „${channel.name}“ ließ sich nicht festhalten: ${describe(err)}`));
  return failure;
}

/** Die Testnachricht. An der Dämpfung vorbei, auch an einen ausgeschalteten Kanal. */
export async function deliverTest(channel: NotificationChannel): Promise<ChannelError | null> {
  return deliver(channel, channelTestMessage(context(await getSettings(), new Date())));
}

/** Die Sache eines Ereignisses für einen Kanal: ein eigener Stand neben dem der Mail. */
function channelSubject(channelId: string, subject: string): string {
  return `channel:${channelId}\n${subject}`;
}

async function dispatchTo(channel: NotificationChannel, event: NotificationEvent, ctx: ChannelMessageContext): Promise<void> {
  const subject = channelSubject(channel.$id, eventSubject(event));
  const key = `${event.type}\n${subject}`;
  const now = ctx.now.getTime();
  const blocked = blockedUntil(now);
  if (blocked.has(key)) return;
  // Vor dem ersten `await` nach der Prüfung, wie bei der Mail.
  blocked.set(key, now + RETRY_PAUSE_MS);
  try {
    const last = Date.parse((await readState(event.type, subject))?.lastSentAt ?? '');
    if (!Number.isNaN(last) && now - last < repeatAfterMs(event.type)) {
      blocked.delete(key);
      return;
    }
    const failure = await deliver(channel, channelMessage(event, ctx));
    if (failure) {
      console.error(`[notify] ${event.type} nicht an den Kanal „${channel.name}“ geschickt: ${failure.message}`);
      return;
    }
    // Eine Entwarnung wiederholt sich nicht von selbst und darf beim nächsten Ausfall wieder kommen.
    if (repeatAfterMs(event.type) === 0) blocked.delete(key);
    else blocked.set(key, now + REPEAT_AFTER_MS);
    await recordSent(event.type, subject, ctx.now.toISOString());
  } catch (err) {
    console.error(`[notify] ${event.type} an den Kanal „${channel.name}“ gescheitert: ${describe(err)}`);
  }
}

/** `only`: nur diese Kanäle. Für die Entwarnung, siehe `resolveOutage`. */
export async function notifyChannels(event: NotificationEvent, only?: ReadonlySet<string>): Promise<void> {
  try {
    const channels = (await listAll<NotificationChannel>(COLLECTIONS.NOTIFICATION_CHANNELS)).filter(
      (channel) => channel.enabled && channel.events.includes(event.type) && (!only || only.has(channel.$id))
    );
    if (channels.length === 0) return;
    const ctx = context(await getSettings(), new Date());
    await Promise.all(channels.map((channel) => dispatchTo(channel, event, ctx)));
  } catch (err) {
    console.error(`[notify] ${event.type} an die Kanäle gescheitert: ${describe(err)}`);
  }
}

/** Der Weg über das SMTP-Konto, neben den Kennungen der Kanäle. */
export const MAIL_OUTLET = 'mail';

export interface ResolvedOutage {
  /** Wann der Ausfall zuerst gemeldet wurde. */
  downSince: string;
  /** Wo er gemeldet wurde: nur dorthin gehört die Entwarnung. */
  outlets: Set<string>;
}

/**
 * Einen gemeldeten Ausfall überall als vorbei vermerken. `null`: er wurde
 * nirgends gemeldet, dann ist auch keine Entwarnung fällig.
 */
export async function resolveOutage(
  subject: string,
  at: string,
  type: 'backend_down' | 'backend_on_reserve' = 'backend_down'
): Promise<ResolvedOutage | null> {
  const outlets = new Set<string>();
  const since: string[] = [];
  const mail = await resolveState(type, subject, at);
  if (mail) {
    outlets.add(MAIL_OUTLET);
    since.push(mail.firstSentAt ?? mail.lastSentAt);
  }
  try {
    for (const channel of await listAll<NotificationChannel>(COLLECTIONS.NOTIFICATION_CHANNELS)) {
      const state = await resolveState(type, channelSubject(channel.$id, subject), at);
      if (!state) continue;
      outlets.add(channel.$id);
      since.push(state.firstSentAt ?? state.lastSentAt);
    }
  } catch (err) {
    console.error(`[notify] Entwarnung an die Kanäle gescheitert: ${describe(err)}`);
  }
  return since.length > 0 ? { downSince: since.sort()[0], outlets } : null;
}
