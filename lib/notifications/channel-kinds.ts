/**
 * Die Arten von Kanälen neben der Mail, und welche Angaben jede braucht.
 *
 * Rein und ohne Node: die Seite „Benachrichtigungen" baut daraus ihren Dialog,
 * `channel-access.ts` prüft dieselben Felder auf dem Server.
 */

import { msgid } from '../i18n/translate';
import { NOTIFICATION_EVENT_TYPES, type ChannelKind, type NotificationEventType } from '../types';

export type ChannelField = 'url' | 'token' | 'chatId' | 'secret';

export interface ChannelFieldInfo {
  name: ChannelField;
  /** Schlüssel für `t()`. */
  label: string;
  placeholder: string;
  /** Wo man die Angabe findet. Steht hinter dem „i". */
  hint: string;
}

export interface ChannelKindInfo {
  kind: ChannelKind;
  label: string;
  fields: readonly ChannelFieldInfo[];
}

const url = (placeholder: string, hint: string): ChannelFieldInfo => ({
  name: 'url',
  label: msgid('Webhook-Adresse'),
  placeholder,
  hint,
});

export const CHANNEL_KIND_INFOS: readonly ChannelKindInfo[] = [
  {
    kind: 'slack',
    label: 'Slack',
    fields: [
      url(
        'https://hooks.slack.com/services/…',
        msgid('In Slack eine App mit „Incoming Webhooks“ anlegen, dem Channel zuordnen und die Adresse kopieren.')
      ),
    ],
  },
  {
    kind: 'mattermost',
    label: 'Mattermost',
    fields: [
      url(
        'https://mattermost.example.org/hooks/…',
        msgid('In Mattermost unter „Integrationen“ einen eingehenden Webhook anlegen und die Adresse kopieren.')
      ),
    ],
  },
  {
    kind: 'discord',
    label: 'Discord',
    fields: [
      url(
        'https://discord.com/api/webhooks/…',
        msgid('In den Einstellungen des Channels unter „Integrationen“ einen Webhook anlegen und die Adresse kopieren.')
      ),
    ],
  },
  {
    kind: 'teams',
    label: 'Microsoft Teams',
    fields: [
      url(
        'https://….environment.api.powerplatform.com/…',
        msgid('In Teams beim Channel unter „Workflows“ die Vorlage für eingehende Webhooks wählen und die Adresse kopieren.')
      ),
    ],
  },
  {
    kind: 'telegram',
    label: 'Telegram',
    fields: [
      {
        name: 'token',
        label: msgid('Token des Bots'),
        placeholder: '123456789:…',
        hint: msgid('Den Token nennt @BotFather in Telegram, sobald der Bot angelegt ist.'),
      },
      {
        name: 'chatId',
        label: msgid('Chat-ID'),
        placeholder: '-1001234567890',
        hint: msgid('Die Nummer des Chats oder der Name eines öffentlichen Channels mit @ davor. Der Bot muss dort Mitglied sein.'),
      },
    ],
  },
  {
    kind: 'webhook',
    label: msgid('Allgemeiner Webhook'),
    fields: [
      url(
        'https://example.org/hooks/tyto',
        msgid('Tyto schickt JSON per POST. Mit http:// geht es nur an Adressen im eigenen Netz.')
      ),
      {
        name: 'secret',
        label: msgid('Schlüssel für die Signatur'),
        placeholder: '',
        hint: msgid('Damit prüft der Empfänger, dass die Nachricht von Tyto kommt und keine Wiederholung ist. Er braucht denselben Schlüssel, mindestens 16 Zeichen.'),
      },
    ],
  },
];

export function channelKindInfo(kind: ChannelKind): ChannelKindInfo {
  return CHANNEL_KIND_INFOS.find((info) => info.kind === kind) ?? CHANNEL_KIND_INFOS[CHANNEL_KIND_INFOS.length - 1];
}

export const MAX_CHANNELS = 20;
export const MAX_CHANNEL_NAME = 60;

/** Womit ein neuer Kanal beginnt: wie bei der Mail alles außer dem Tagesbericht. */
export const DEFAULT_CHANNEL_EVENTS: readonly NotificationEventType[] = NOTIFICATION_EVENT_TYPES.filter(
  (type) => type !== 'crowdsec_report'
);
