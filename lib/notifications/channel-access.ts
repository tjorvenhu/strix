/**
 * Der Zugang eines Kanals: Adresse, Token, Schlüssel. Prüfen, was eingegeben
 * wird, und entscheiden, wohin unverschlüsselt geschickt werden darf.
 *
 * Bei Slack, Mattermost, Discord und Teams ist die Adresse selbst das
 * Geheimnis: wer sie kennt, schreibt in den Channel. Deshalb liegt der ganze
 * Zugang als ein verschlüsselter Text in der Zeile, und keine Meldung hier
 * nennt den eingegebenen Wert.
 *
 * Rein: keine Datenbank, kein Netz.
 */

import net from 'node:net';
import { msg, msgid, type Message } from '../i18n/translate';
import type { ChannelKind } from '../types';
import { channelKindInfo, type ChannelField } from './channel-kinds';

/** Im Klartext. Verlässt den Server nur in Richtung des Dienstes. */
export type ChannelAccess = Partial<Record<ChannelField, string>>;

/* ── Eigenes Netz ── */

const OWN_NETWORK = new net.BlockList();
OWN_NETWORK.addSubnet('10.0.0.0', 8, 'ipv4');
OWN_NETWORK.addSubnet('172.16.0.0', 12, 'ipv4');
OWN_NETWORK.addSubnet('192.168.0.0', 16, 'ipv4');
// Overlay-Netze (Tailscale) und Anschlüsse hinter dem NAT des Anbieters.
OWN_NETWORK.addSubnet('100.64.0.0', 10, 'ipv4');
OWN_NETWORK.addSubnet('127.0.0.0', 8, 'ipv4');
OWN_NETWORK.addAddress('::1', 'ipv6');
OWN_NETWORK.addSubnet('fc00::', 7, 'ipv6');

/**
 * Ob eine IP-Adresse im eigenen Netz liegt. 169.254.0.0/16 gehört nicht dazu:
 * dort antwortet bei Cloud-Anbietern der Dienst mit den Zugangsdaten der
 * Maschine.
 */
export function inOwnNetwork(address: string): boolean {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  const plain = mapped ? mapped[1] : address;
  const family = net.isIP(plain);
  if (family === 0) return false;
  return OWN_NETWORK.check(plain, family === 6 ? 'ipv6' : 'ipv4');
}

/** Der Host einer Adresse ohne die Klammern um eine IPv6-Adresse. */
export function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '');
}

/* ── Prüfungen ── */

const MAX_URL = 2000;

/**
 * Eine Webhook-Adresse in der Form, in der sie gespeichert wird. Nur https,
 * außer beim allgemeinen Webhook. Dort wird eine IP-Adresse gleich geprüft,
 * ein Name erst beim Verbinden (`channel-transport.ts`): wohin er zeigt, kann sich
 * ändern.
 */
export function checkWebhookUrl(kind: ChannelKind, input: string): { url: string } | { error: Message } {
  if (input.length > MAX_URL) return { error: msg('Die Webhook-Adresse ist zu lang.') };
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return { error: msg('Die Webhook-Adresse ist keine gültige URL.') };
  }
  if (parsed.username || parsed.password) {
    return { error: msg('Die Webhook-Adresse darf keinen Benutzernamen und kein Passwort enthalten.') };
  }
  if (kind === 'webhook') {
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { error: msg('Die Webhook-Adresse beginnt mit https:// oder, im eigenen Netz, mit http://.') };
    }
    const host = hostOf(parsed);
    if (parsed.protocol === 'http:' && net.isIP(host) !== 0 && !inOwnNetwork(host)) {
      return { error: msg('Mit http:// geht es nur an Adressen im eigenen Netz. Nach außen braucht es https://.') };
    }
  } else if (parsed.protocol !== 'https:') {
    return { error: msg('Die Webhook-Adresse beginnt mit https://.') };
  }
  parsed.hash = '';
  return { url: parsed.toString() };
}

const TELEGRAM_TOKEN = /^\d{5,20}:[A-Za-z0-9_-]{20,100}$/;
const TELEGRAM_CHAT = /^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{3,63})$/;
const MIN_SECRET = 16;
const MAX_SECRET = 200;

function checkField(kind: ChannelKind, field: ChannelField, value: string): { value: string } | { error: Message } {
  switch (field) {
    case 'url': {
      const checked = checkWebhookUrl(kind, value);
      return 'error' in checked ? checked : { value: checked.url };
    }
    case 'token':
      return TELEGRAM_TOKEN.test(value) ? { value } : { error: msg('Der Token des Bots hat nicht die Form, die Telegram vergibt.') };
    case 'chatId':
      return TELEGRAM_CHAT.test(value)
        ? { value }
        : { error: msg('Die Chat-ID ist eine Zahl oder ein Name mit @ davor.') };
    case 'secret':
      if (value.length < MIN_SECRET || value.length > MAX_SECRET) {
        return { error: msg('Der Schlüssel für die Signatur hat {min} bis {max} Zeichen.', { min: MIN_SECRET, max: MAX_SECRET }) };
      }
      return { value };
  }
}

const MISSING_FIELD: Record<ChannelField, string> = {
  url: msgid('Die Webhook-Adresse fehlt.'),
  token: msgid('Der Token des Bots fehlt.'),
  chatId: msgid('Die Chat-ID fehlt.'),
  secret: msgid('Der Schlüssel für die Signatur fehlt.'),
};

/**
 * Der Zugang nach einer Eingabe. Ein leeres oder fehlendes Feld behält den
 * gespeicherten Wert, Felder einer anderen Art fallen weg.
 */
export function mergeAccess(
  kind: ChannelKind,
  current: ChannelAccess | null,
  input: Record<string, unknown>
): { access: ChannelAccess } | { error: Message } {
  const access: ChannelAccess = {};
  for (const { name } of channelKindInfo(kind).fields) {
    const given = input[name];
    if (given !== undefined && given !== null && typeof given !== 'string') {
      return { error: msg('Das Feld {field} erwartet einen Text.', { field: name }) };
    }
    const value = given?.trim() || current?.[name];
    if (!value) return { error: { text: MISSING_FIELD[name] } };
    const checked = checkField(kind, name, value);
    if ('error' in checked) return checked;
    access[name] = checked.value;
  }
  return { access };
}

/** Der entschlüsselte Text einer Zeile als Zugang, oder `null`, wenn er keiner ist. */
export function parseAccess(plain: string): ChannelAccess | null {
  try {
    const value: unknown = JSON.parse(plain);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    return Object.fromEntries(Object.entries(value).filter(([, entry]) => typeof entry === 'string')) as ChannelAccess;
  } catch {
    return null;
  }
}
