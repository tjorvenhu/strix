/**
 * Was in der Nachricht an einen Kanal steht: Titel, ein kurzer Satz, das Ziel
 * und der Link in die Oberfläche. Der Titel ist der Betreff der Mail zum
 * selben Ereignis, damit beide dasselbe sagen.
 *
 * Rein, wie `mails.ts`. Wie der Text bei Slack oder Telegram aussieht, steht
 * in `channel-format.ts`: hier wird nichts maskiert.
 */

import { randomUUID } from 'node:crypto';
import { createTranslator, type Locale, type Translator } from '../i18n';
import { formatCount } from '../i18n/format';
import type { NotificationEventType } from '../types';
import type { NotificationEvent } from './events';
import { COMPONENT_LABELS, notificationHeadline } from './mails';

export type ChannelSeverity = 'danger' | 'warning' | 'success' | 'info';

export interface ChannelMessage {
  /** Eindeutig je Nachricht. Der allgemeine Webhook schickt sie mit. */
  id: string;
  event: NotificationEventType | 'test';
  severity: ChannelSeverity;
  title: string;
  text: string;
  /** Worum es geht: Domains, ein Container, ein Bestandteil. */
  target: string | null;
  /** Name des Servers. */
  node: string;
  at: string;
  link: { label: string; url: string } | null;
  /** Beschriftungen in der Sprache der Nachricht. */
  labels: { target: string; node: string };
}

export interface ChannelMessageContext {
  nodeName: string;
  publicUrl: string | null;
  locale?: Locale;
  now: Date;
}

export const SEVERITIES: Record<NotificationEventType, ChannelSeverity> = {
  certificate_renewal_failed: 'danger',
  certificate_expiring: 'warning',
  backend_ca_expiring: 'warning',
  backend_down: 'danger',
  backend_recovered: 'success',
  haproxy_down: 'danger',
  run_failed: 'danger',
  update_available: 'info',
  update_completed: 'success',
  update_failed: 'danger',
  backup_failed: 'danger',
  audit_forward_failed: 'warning',
  sync_failed: 'warning',
  crowdsec_down: 'warning',
  crowdsec_report: 'info',
};

const MAX_TEXT = 500;
const MAX_LISTED = 5;

/** Auf höchstens `max` Zeichen, ohne ein Zeichen aus zwei Hälften zu zerschneiden. */
export function clip(value: string, max: number): string {
  const chars = [...value];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : value;
}

/** Eine Zeile: Umbrüche und Steuerzeichen aus einer Fehlermeldung werden zu Leerzeichen. */
export function oneLine(value: string): string {
  return value.replace(/[\s\p{Cc}]+/gu, ' ').trim();
}

function list(values: readonly string[], t: Translator['t']): string | null {
  if (values.length === 0) return null;
  const shown = values.slice(0, MAX_LISTED).join(', ');
  return values.length > MAX_LISTED ? t('{list} und {count} weitere', { list: shown, count: values.length - MAX_LISTED }) : shown;
}

function fault(value: string, t: Translator['t']): string {
  return clip(oneLine(value), MAX_TEXT) || t('Keine Meldung.');
}

/** Bei der Ausgabe einer Maschine steht der Fehler am Ende. */
function faultTail(value: string, t: Translator['t']): string {
  const chars = [...oneLine(value)];
  if (chars.length === 0) return t('Keine Ausgabe.');
  return chars.length > MAX_TEXT ? `…${chars.slice(-(MAX_TEXT - 1)).join('')}` : chars.join('');
}

function content(event: NotificationEvent, { t, locale }: Translator): { text: string; target: string | null } {
  switch (event.type) {
    case 'certificate_renewal_failed':
      return { text: faultTail(event.output, t), target: 'acme.sh' };
    case 'certificate_expiring': {
      const sorted = [...event.certificates].sort((a, b) => a.daysLeft - b.daysLeft);
      return {
        text: sorted.some((cert) => cert.uploaded)
          ? t('Hochgeladene Zertifikate erneuert niemand von selbst.')
          : t('Die Erneuerung über acme.sh ist bisher nicht gelungen.'),
        target: list(sorted.map((cert) => cert.mainDomain), t),
      };
    }
    case 'backend_ca_expiring':
      return {
        text: t('Nach dem Ablauf lehnt HAProxy die Ziele ab, die dagegen prüfen.'),
        target: list(event.authorities.map((ca) => ca.name), t),
      };
    case 'backend_down':
      return {
        text:
          event.kind === 'stream'
            ? t('Verbindungen über diese Weiterleitung kommen nicht zustande.')
            : t('Anfragen bekommen eine Fehlerseite.'),
        target: list(event.addresses, t) ?? event.id,
      };
    case 'backend_recovered':
      return {
        text: t('{up} von {total} Zielen antworten.', { up: event.up, total: event.total }),
        target: list(event.addresses, t) ?? event.id,
      };
    case 'haproxy_down':
      return { text: t('Über diesen Server ist keine Domain und keine Weiterleitung erreichbar.'), target: event.container };
    case 'run_failed':
      return { text: fault(event.error, t), target: event.addresses || event.entry };
    case 'update_available':
      return {
        text: t('Läuft: {current}. Verfügbar: {latest}.', {
          current: event.currentVersion ?? t('Version unbekannt'),
          latest: event.latestVersion ?? t('Version unbekannt'),
        }),
        target: COMPONENT_LABELS[event.component],
      };
    case 'update_completed':
      return { text: t('Das Update ist ohne Fehler durchgelaufen.'), target: COMPONENT_LABELS[event.component] };
    case 'update_failed':
      return { text: fault(event.error, t), target: COMPONENT_LABELS[event.component] };
    case 'backup_failed':
      return { text: fault(event.detail, t), target: null };
    // Ohne die Adresse des Empfängers: in ihr kann ein Token stehen.
    case 'audit_forward_failed':
      return {
        text: t('Der Empfänger nimmt nichts an. Die Einträge bleiben in Tyto und gehen später hinaus.'),
        target: event.destination === 'syslog' ? 'Syslog' : t('HTTP-Endpunkt'),
      };
    case 'sync_failed':
      return { text: fault(event.error, t), target: event.peer };
    case 'crowdsec_down':
      return {
        text:
          event.role === 'bouncer'
            ? t('HAProxy lässt jede Anfrage ungeprüft durch. WAF und Sperren wirken nicht.')
            : t('Die WAF prüft keine Anfrage, und es entstehen keine neuen Sperren.'),
        target: event.container,
      };
    case 'crowdsec_report':
      return {
        text: t('WAF-Treffer: {waf}. Erkannt im Log: {scenario}. Verschiedene Adressen: {sources}.', {
          waf: formatCount(locale, event.totals.waf),
          scenario: formatCount(locale, event.totals.scenario),
          sources: formatCount(locale, event.totals.sources),
        }),
        target: null,
      };
  }
}

export function channelMessage(event: NotificationEvent, ctx: ChannelMessageContext): ChannelMessage {
  const translator = createTranslator(ctx.locale);
  const { t } = translator;
  const headline = notificationHeadline(event, translator.locale);
  const { text, target } = content(event, translator);
  return {
    id: randomUUID(),
    event: event.type,
    severity: SEVERITIES[event.type],
    title: oneLine(headline.subject),
    text,
    target,
    node: ctx.nodeName,
    at: ctx.now.toISOString(),
    link: headline.action && ctx.publicUrl ? { label: headline.action.label, url: `${ctx.publicUrl}${headline.action.path}` } : null,
    labels: { target: t('Ziel'), node: t('Server') },
  };
}

export function channelTestMessage(ctx: ChannelMessageContext): ChannelMessage {
  const { t } = createTranslator(ctx.locale);
  return {
    id: randomUUID(),
    event: 'test',
    severity: 'info',
    title: t('Testnachricht von Tyto'),
    text: t('Der Kanal funktioniert. Benachrichtigungen kommen ab jetzt hier an.'),
    target: null,
    node: ctx.nodeName,
    at: ctx.now.toISOString(),
    link: ctx.publicUrl ? { label: t('Benachrichtigungen öffnen'), url: `${ctx.publicUrl}/notifications?bereich=kanaele` } : null,
    labels: { target: t('Ziel'), node: t('Server') },
  };
}
