/**
 * Eine Nachricht in der Form, die der jeweilige Dienst erwartet: je Dienst eine
 * reine Funktion, die den Rumpf der Anfrage liefert.
 *
 * ── Was von außen kommt, wird maskiert ──
 *
 * Domains, Namen von Einträgen und vor allem Fehlermeldungen schreibt nicht
 * Strix. Ein `<!channel>`, ein `@everyone` oder ein `[Link](…)` darin soll
 * niemanden rufen und nirgends hinführen. Wo ein Dienst Felder ohne Auszeichnung
 * kennt (Slack `plain_text`, Teams `TextRun`), stehen die Texte dort.
 *
 * Gekürzt wird vor dem Maskieren: danach schnitte man eine Maskierung entzwei.
 */

import { createHmac } from 'node:crypto';
import type { ChannelKind } from '../types';
import type { ChannelAccess } from './channel-access';
import { clip, type ChannelMessage, type ChannelSeverity } from './channel-message';

/** Kürzen, bis auch die maskierte Fassung in die Grenze des Dienstes passt. */
function fit(value: string, max: number, escape: (text: string) => string): string {
  let length = max;
  let out = escape(clip(value, length));
  while (out.length > max && length > 1) {
    length = Math.max(1, Math.min(length - 1, Math.floor((length * max) / out.length)));
    out = escape(clip(value, length));
  }
  return out;
}

/** Ziel und Server als Zeilen „Beschriftung: Wert". */
function facts(message: ChannelMessage): { label: string; value: string }[] {
  return [
    ...(message.target ? [{ label: message.labels.target, value: message.target }] : []),
    { label: message.labels.node, value: message.node },
  ];
}

function escapeEntities(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* ── Slack ── */

export const escapeSlack = escapeEntities;

export function slackPayload(message: ChannelMessage): Record<string, unknown> {
  const plain = (text: string, max: number) => ({ type: 'plain_text', text: fit(text, max, escapeSlack), emoji: false });
  return {
    // Für die Benachrichtigung am Gerät und für Clients, die keine Blöcke zeigen.
    text: fit(message.title, 300, escapeSlack),
    blocks: [
      { type: 'header', text: plain(message.title, 150) },
      {
        type: 'section',
        text: plain(message.text, 2900),
        fields: facts(message).map((fact) => plain(`${fact.label}\n${fact.value}`, 1900)),
      },
      // Kein Knopf: ein eingehender Webhook hat keinen Empfänger für Klicks, Slack zeigt dann eine Warnung.
      ...(message.link
        ? [{ type: 'section', text: { type: 'mrkdwn', text: `<${escapeSlack(message.link.url)}|${escapeSlack(message.link.label)}>` } }]
        : []),
    ],
  };
}

/* ── Mattermost ── */

/**
 * `<`, `>` und `&` als Entity, die übrigen Zeichen von Markdown mit Schrägstrich.
 * Eine Erwähnung (`@channel`) lässt sich nicht maskieren: ein Zeichen ohne
 * Breite hinter dem @ nimmt ihr die Wirkung.
 */
export function escapeMattermost(text: string): string {
  return escapeEntities(text.replace(/[\\`*_{}[\]()#+!|~-]/g, '\\$&'))
    .replace(/^(\d+)\./, '$1\\.')
    .replace(/@/g, '@\u200b');
}

export function mattermostPayload(message: ChannelMessage): Record<string, unknown> {
  const lines = [
    `**${fit(message.title, 500, escapeMattermost)}**`,
    fit(message.text, 3000, escapeMattermost),
    facts(message)
      .map((fact) => `${escapeMattermost(fact.label)}: ${fit(fact.value, 1500, escapeMattermost)}`)
      .join('\n'),
    ...(message.link ? [`[${escapeMattermost(message.link.label)}](${markdownUrl(message.link.url)})`] : []),
  ];
  return { text: lines.join('\n\n') };
}

/** Eine Klammer oder ein Leerzeichen in der Adresse beendete den Link. */
function markdownUrl(url: string): string {
  return url.replace(/[()\s<>]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

/* ── Discord ── */

export function escapeDiscord(text: string): string {
  return text.replace(/[\\`*_~|<>[\]()#@:-]/g, '\\$&').replace(/^(\d+)\./, '$1\\.');
}

export function discordPayload(message: ChannelMessage): Record<string, unknown> {
  const link = message.link ? `\n\n[${escapeDiscord(message.link.label)}](${markdownUrl(message.link.url)})` : '';
  return {
    embeds: [
      {
        title: fit(message.title, 256, escapeDiscord),
        description: `${fit(message.text, 3000, escapeDiscord)}${link}`,
        fields: facts(message).map((fact) => ({ name: fact.label, value: fit(fact.value, 1000, escapeDiscord), inline: true })),
        timestamp: message.at,
      },
    ],
    // Niemanden rufen, auch wenn in einer Fehlermeldung @everyone steht.
    allowed_mentions: { parse: [] },
  };
}

/* ── Microsoft Teams ── */

const TEAMS_COLORS: Record<ChannelSeverity, string> = {
  danger: 'Attention',
  warning: 'Warning',
  success: 'Good',
  info: 'Default',
};

/**
 * Eine Adaptive Card im Umschlag, den der Webhook von „Workflows" erwartet.
 * `TextBlock` deutete Markdown, `TextRun` zeigt den Text, wie er ist.
 */
export function teamsPayload(message: ChannelMessage): Record<string, unknown> {
  const rich = (inlines: Record<string, unknown>[]) => ({
    type: 'RichTextBlock',
    inlines: inlines.map((inline) => ({ type: 'TextRun', ...inline })),
  });
  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          msteams: { width: 'Full' },
          body: [
            rich([{ text: clip(message.title, 300), size: 'Medium', weight: 'Bolder', color: TEAMS_COLORS[message.severity] }]),
            rich([{ text: clip(message.text, 3000) }]),
            ...facts(message).map((fact) =>
              rich([{ text: `${fact.label}: `, isSubtle: true }, { text: clip(fact.value, 1500) }])
            ),
          ],
          ...(message.link ? { actions: [{ type: 'Action.OpenUrl', title: message.link.label, url: message.link.url }] } : {}),
        },
      },
    ],
  };
}

/* ── Telegram ── */

/** Text in HTML und in einem Attribut in Anführungszeichen. */
export function escapeTelegram(text: string): string {
  return escapeEntities(text).replace(/"/g, '&quot;');
}

export function telegramPayload(message: ChannelMessage, chatId: string): Record<string, unknown> {
  const text = [
    `<b>${escapeTelegram(clip(message.title, 300))}</b>`,
    escapeTelegram(clip(message.text, 2000)),
    '',
    ...facts(message).map((fact) => `${escapeTelegram(fact.label)}: ${escapeTelegram(clip(fact.value, 700))}`),
    ...(message.link ? [`<a href="${escapeTelegram(message.link.url)}">${escapeTelegram(message.link.label)}</a>`] : []),
  ].join('\n');
  return { chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
}

/* ── Allgemeiner Webhook ── */

/** Klartext in Feldern. Die Namen bleiben: Programme lesen sie. */
export function webhookPayload(message: ChannelMessage): Record<string, unknown> {
  return {
    id: message.id,
    event: message.event,
    severity: message.severity,
    title: message.title,
    text: message.text,
    target: message.target,
    server: message.node,
    url: message.link?.url ?? null,
    at: message.at,
  };
}

export const TIMESTAMP_HEADER = 'X-Strix-Timestamp';
export const SIGNATURE_HEADER = 'X-Strix-Signature';
export const ID_HEADER = 'X-Strix-Id';

/**
 * HMAC-SHA256 über `<Zeitstempel>.<Rumpf>`. Der Zeitstempel ist mit
 * unterschrieben: wer eine mitgelesene Anfrage später noch einmal schickt, kann
 * ihn nicht erneuern, und der Empfänger lehnt eine alte ab.
 */
export function signature(secret: string, timestamp: number, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex')}`;
}

/* ── Anfrage ── */

export interface ChannelRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** Aus Nachricht und Zugang die fertige Anfrage. Der Zugang ist geprüft (`mergeAccess`). */
export function channelRequest(kind: ChannelKind, access: ChannelAccess, message: ChannelMessage, now: number): ChannelRequest {
  const plain = (url: string | undefined, payload: Record<string, unknown>): ChannelRequest => ({
    url: url ?? '',
    headers: {},
    body: JSON.stringify(payload),
  });
  switch (kind) {
    case 'slack':
      return plain(access.url, slackPayload(message));
    case 'mattermost':
      return plain(access.url, mattermostPayload(message));
    case 'discord':
      return plain(access.url, discordPayload(message));
    case 'teams':
      return plain(access.url, teamsPayload(message));
    case 'telegram':
      return plain(`https://api.telegram.org/bot${access.token ?? ''}/sendMessage`, telegramPayload(message, access.chatId ?? ''));
    case 'webhook': {
      const request = plain(access.url, webhookPayload(message));
      const timestamp = Math.floor(now / 1000);
      request.headers = {
        [ID_HEADER]: message.id,
        [TIMESTAMP_HEADER]: String(timestamp),
        [SIGNATURE_HEADER]: signature(access.secret ?? '', timestamp, request.body),
      };
      return request;
    }
  }
}
