'use client';

import { useState } from 'react';
import { Loader2, MessageSquare, Pencil, Plus, Send, Trash2, Webhook } from 'lucide-react';
import ErrorNote from '@/components/ErrorNote';
import { useApp } from '@/components/AppShell';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { SkeletonRows } from '@/components/Skeleton';
import { errorText } from '@/components/errorText';
import { useNow } from '@/components/useNow';
import { formatAgo, formatDateTime } from '@/components/system/format';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useT } from '@/lib/i18n/react';
// Rein: Namen und Felder der Arten.
import { channelKindInfo } from '@/lib/notifications/channel-kinds';
import { CROWDSEC_EVENT_TYPES } from '@/lib/notifications/events';
import { NOTIFICATION_EVENT_TYPES } from '@/lib/types';
// Nur Typen: die Datei dahinter erreicht `lib/db`.
import type { ChannelTestResult, ChannelView } from '@/lib/notifications/channels';
import ChannelDialog from './ChannelDialog';

interface Props {
  /** `null`, solange die Liste noch nicht geladen ist. */
  channels: ChannelView[] | null;
  /** Gesetzt, wenn das Laden scheiterte. */
  error: string;
  reload: () => Promise<void>;
}

/** Der Reiter „Kanäle" der Seite „Benachrichtigungen": wohin außer per Mail gemeldet wird. */
export default function ChannelsPanel({ channels, error, reload }: Props) {
  const { apiFetch, session } = useApp();
  const confirm = useConfirm();
  const { notify } = useToast();
  const { t, locale } = useT();
  const now = useNow(30_000);

  /** `'new'` oder der Kanal, der bearbeitet wird. */
  const [editing, setEditing] = useState<ChannelView | 'new' | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);

  // Was ohne CrowdSec nicht vorkommen kann, zählt auch nicht mit.
  const offered = NOTIFICATION_EVENT_TYPES.filter(
    (type) => session.features?.crowdsec === true || !CROWDSEC_EVENT_TYPES.includes(type)
  );

  async function toggle(channel: ChannelView, enabled: boolean) {
    setToggling(channel.id);
    try {
      const res = await apiFetch(`/api/notifications/channels/${channel.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      await reload();
      notify({
        variant: 'success',
        message: enabled
          ? t('„{label}“ ist eingeschaltet.', { label: channel.name })
          : t('„{label}“ ist ausgeschaltet.', { label: channel.name }),
      });
    } catch (err: unknown) {
      notify({ variant: 'error', message: errorText(err, t('Der Schalter ließ sich nicht speichern.')) });
    } finally {
      setToggling(null);
    }
  }

  async function sendTest(channel: ChannelView) {
    setTesting(channel.id);
    try {
      const res = await apiFetch(`/api/notifications/channels/${channel.id}/test`, { method: 'POST' });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      const result = body.data as ChannelTestResult;
      if (result.sent) {
        notify({
          variant: 'success',
          title: t('Testnachricht gesendet'),
          message: t('{name} hat die Testnachricht angenommen.', { name: channel.name }),
        });
      } else {
        notify({
          variant: 'error',
          title: t('Testnachricht nicht gesendet'),
          message: result.error ? t(result.error.text, result.error.params) : t('Die Testnachricht ließ sich nicht senden.'),
        });
      }
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: t('Testnachricht nicht gesendet'),
        message: errorText(err, t('Die Testnachricht ließ sich nicht senden.')),
      });
    } finally {
      setTesting(null);
      void reload();
    }
  }

  async function remove(channel: ChannelView) {
    await confirm({
      title: t('Kanal entfernen?'),
      message: t('An „{name}“ gehen danach keine Meldungen mehr. Der gespeicherte Zugang wird entfernt.', { name: channel.name }),
      confirmLabel: t('Entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: async () => {
        const res = await apiFetch(`/api/notifications/channels/${channel.id}`, { method: 'DELETE' });
        const body = await res.json();
        if (!res.ok || !body.success) throw new Error(body.error || t('Der Kanal ließ sich nicht entfernen.'));
        await reload();
        notify({ variant: 'success', message: t('„{name}“ ist entfernt.', { name: channel.name }) });
      },
    });
  }

  function badge(channel: ChannelView) {
    if (!channel.accessReadable) return { tone: 'badge-danger', text: t('Zugang nicht lesbar') };
    if (channel.last && !channel.last.ok) return { tone: 'badge-danger', text: t('Gescheitert') };
    if (channel.last) return { tone: 'badge-success', text: t('Zugestellt') };
    return { tone: 'badge-neutral', text: t('Noch nichts gesendet') };
  }

  return (
    <>
      <div className="card sys-block">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Webhook size={17} strokeWidth={1.5} />
              {t('Kanäle')}
              <InfoHint
                text={t(
                  'Je Kanal gilt eine eigene Auswahl an Ereignissen, unabhängig von den Schaltern für die Mail. Dieselbe Sache kommt auch hier höchstens einmal am Tag. Die Nachrichten gehen in der Sprache hinaus, die unter „Empfänger“ für die Mails gewählt ist.'
                )}
              />
            </h2>
            <p className="card-subtitle">{t('Meldungen an Slack, Teams, Telegram und andere Dienste.')}</p>
          </div>
          {channels !== null && channels.length > 0 && (
            <button className="btn btn-primary" type="button" onClick={() => setEditing('new')}>
              <Plus size={16} strokeWidth={1.5} />
              {t('Kanal anlegen')}
            </button>
          )}
        </div>

        {error && <div className="alert alert-danger"><ErrorNote text={error} /></div>}

        {channels === null ? (
          !error && <SkeletonRows count={3} />
        ) : channels.length === 0 ? (
          <div className="empty-state">
            <MessageSquare size={40} strokeWidth={1.5} />
            <h3>{t('Noch kein Kanal')}</h3>
            <p>{t('Legen Sie einen Kanal an, damit Ausfälle und Fehler auch in Ihrem Chat ankommen.')}</p>
            <button className="btn btn-primary" type="button" onClick={() => setEditing('new')}>
              <Plus size={16} strokeWidth={1.5} />
              {t('Kanal anlegen')}
            </button>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>{t('Kanal')}</th>
                  <th>{t('Zustand')}</th>
                  <th>{t('Eingeschaltet')}</th>
                  <th aria-label={t('Aktionen')} />
                </tr>
              </thead>
              <tbody>
                {channels.map((channel) => {
                  const state = badge(channel);
                  const failure = channel.last && !channel.last.ok ? channel.last.error : null;
                  return (
                    <tr key={channel.id}>
                      <td data-label="primary">
                        <div className="hapm-channel-name">
                          <strong>{channel.name}</strong>
                          <span className="form-hint">{t(channelKindInfo(channel.kind).label)}</span>
                          <span className="form-hint">
                            {t('{count} von {total} Ereignissen', {
                              count: channel.events.filter((type) => offered.includes(type)).length,
                              total: offered.length,
                            })}
                          </span>
                        </div>
                      </td>
                      <td data-label={t('Zustand')}>
                        <div className="hapm-channel-state">
                          <span
                            className={`badge-status ${state.tone}`}
                            data-tooltip={channel.last ? formatDateTime(channel.last.at, locale) : undefined}
                          >
                            <span className="dot" />
                            {state.text}
                          </span>
                          {failure && <span className="form-hint">{t(failure.text, failure.params)}</span>}
                          {channel.last && (
                            <span className="form-hint">
                              {t('Zuletzt gesendet: {when}', {
                                when: channel.last.sentAt ? formatAgo(now, channel.last.sentAt, locale) : t('noch nie'),
                              })}
                            </span>
                          )}
                        </div>
                      </td>
                      <td data-label={t('Eingeschaltet')}>
                        <label className="toggle-switch">
                          <input
                            type="checkbox"
                            aria-label={t('{name} einschalten', { name: channel.name })}
                            checked={channel.enabled}
                            disabled={toggling !== null}
                            onChange={(event) => void toggle(channel, event.target.checked)}
                          />
                          <span className="toggle-slider" />
                        </label>
                      </td>
                      <td data-label="actions">
                        <div className="actions hapm-actions-end">
                          <button
                            className="btn btn-secondary btn-sm"
                            type="button"
                            disabled={testing !== null}
                            onClick={() => void sendTest(channel)}
                          >
                            {testing === channel.id ? (
                              <Loader2 size={14} strokeWidth={1.5} className="spin" />
                            ) : (
                              <Send size={14} strokeWidth={1.5} />
                            )}
                            {t('Test senden')}
                          </button>
                          <button
                            className="btn btn-ghost btn-icon btn-sm"
                            type="button"
                            data-tooltip={t('Bearbeiten')}
                            aria-label={t('{name} bearbeiten', { name: channel.name })}
                            onClick={() => setEditing(channel)}
                          >
                            <Pencil size={16} strokeWidth={1.5} />
                          </button>
                          <button
                            className="btn btn-ghost btn-icon btn-sm"
                            type="button"
                            data-tooltip={t('Entfernen')}
                            data-tooltip-pos="left"
                            aria-label={t('{name} entfernen', { name: channel.name })}
                            onClick={() => void remove(channel)}
                          >
                            <Trash2 size={16} strokeWidth={1.5} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing !== null && (
        <ChannelDialog
          channel={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            await reload();
            setEditing(null);
          }}
        />
      )}
    </>
  );
}
