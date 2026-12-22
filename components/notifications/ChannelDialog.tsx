'use client';

import { useState, type FormEvent } from 'react';
import { KeyRound, Loader2, Plus, Save, X } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import Select from '@/components/Select';
import FormHint from '@/components/FormHint';
import { errorText } from '@/components/errorText';
import { suggestPassword } from '@/components/suggestPassword';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useT } from '@/lib/i18n/react';
import {
  CHANNEL_KIND_INFOS,
  DEFAULT_CHANNEL_EVENTS,
  MAX_CHANNEL_NAME,
  channelKindInfo,
  type ChannelField,
} from '@/lib/notifications/channel-kinds';
import { CROWDSEC_EVENT_TYPES, NOTIFICATION_EVENT_GROUPS } from '@/lib/notifications/events';
import type { ChannelView } from '@/lib/notifications/channels';
import type { ChannelKind, NotificationEventType } from '@/lib/types';

interface Props {
  /** `null`: ein neuer Kanal. */
  channel: ChannelView | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

/**
 * Einen Kanal anlegen oder ändern. Der gespeicherte Zugang kommt nie zurück:
 * beim Ändern sind seine Felder leer, und leer heißt „bleibt".
 */
export default function ChannelDialog({ channel, onClose, onSaved }: Props) {
  const { apiFetch, session } = useApp();
  const { notify } = useToast();
  const { t } = useT();

  const [kind, setKind] = useState<ChannelKind>(channel?.kind ?? 'slack');
  const [name, setName] = useState(channel?.name ?? '');
  const [access, setAccess] = useState<Partial<Record<ChannelField, string>>>({});
  /** Ein erzeugter Schlüssel ist sichtbar: man muss ihn beim Empfänger eintragen. */
  const [secretVisible, setSecretVisible] = useState(false);
  const [events, setEvents] = useState<ReadonlySet<NotificationEventType>>(new Set(channel?.events ?? DEFAULT_CHANNEL_EVENTS));
  const [saving, setSaving] = useState(false);

  const info = channelKindInfo(kind);
  /** Beim Ändern darf der Zugang leer bleiben, solange der gespeicherte lesbar ist. */
  const keepsAccess = channel !== null && channel.accessReadable;
  const groups = NOTIFICATION_EVENT_GROUPS.filter(
    (group) => session.features?.crowdsec === true || !group.events.every((event) => CROWDSEC_EVENT_TYPES.includes(event.type))
  );
  const offered = groups.flatMap((group) => group.events.map((event) => event.type));

  const missing =
    name.trim() === ''
      ? t('Es fehlt noch der Name des Kanals.')
      : !keepsAccess && info.fields.some((field) => !access[field.name]?.trim())
        ? t('Es fehlt noch der Zugang zum Dienst.')
        : !offered.some((type) => events.has(type))
          ? t('Wählen Sie mindestens ein Ereignis.')
          : null;

  function setEvent(type: NotificationEventType, enabled: boolean) {
    const next = new Set(events);
    if (enabled) next.add(type);
    else next.delete(type);
    setEvents(next);
  }

  /** Alle oder keines von denen, die hier zu sehen sind. Die übrigen bleiben, wie sie sind. */
  function setAll(enabled: boolean) {
    const next = new Set(events);
    for (const type of offered) {
      if (enabled) next.add(type);
      else next.delete(type);
    }
    setEvents(next);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (missing) return;
    setSaving(true);
    const given = Object.fromEntries(info.fields.map(({ name: field }) => [field, access[field]?.trim() ?? '']).filter(([, value]) => value));
    try {
      const res = await apiFetch(channel ? `/api/notifications/channels/${channel.id}` : '/api/notifications/channels', {
        method: channel ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          events: [...events],
          ...(channel ? {} : { kind }),
          ...(channel && Object.keys(given).length === 0 ? {} : { access: given }),
        }),
      });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      notify({
        variant: 'success',
        message: channel
          ? t('„{name}“ ist gespeichert.', { name: name.trim() })
          : t('„{name}“ ist angelegt. Ein Test zeigt, ob die Nachricht ankommt.', { name: name.trim() }),
      });
      await onSaved();
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: channel ? t('Speichern fehlgeschlagen') : t('Anlegen fehlgeschlagen'),
        message: errorText(err, t('Der Kanal ließ sich nicht speichern.')),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={(event) => event.target === event.currentTarget && !saving && onClose()}>
      <div className="modal modal-form" role="dialog" aria-modal="true" aria-labelledby="channel-title">
        <div className="modal-header">
          <h2 className="modal-title" id="channel-title">{channel ? t('Kanal bearbeiten') : t('Kanal anlegen')}</h2>
          <button type="button" className="modal-close" onClick={onClose} disabled={saving} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </div>
        <form onSubmit={save}>
          <div className="modal-body">
            <div className="form-row">
              <div className="form-group">
                <label className="form-label" htmlFor="channel-kind">{t('Dienst')}</label>
                <Select
                  id="channel-kind"
                  value={kind}
                  options={CHANNEL_KIND_INFOS.map((option) => ({ value: option.kind, label: t(option.label) }))}
                  disabled={saving || channel !== null}
                  onChange={(value) => {
                    setKind(value);
                    // Die Adresse des einen Dienstes ist beim anderen falsch.
                    setAccess({});
                    setSecretVisible(false);
                  }}
                />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="channel-name">{t('Name')}</label>
                <input
                  id="channel-name"
                  className="form-input"
                  type="text"
                  maxLength={MAX_CHANNEL_NAME}
                  placeholder={t('Bereitschaft')}
                  value={name}
                  disabled={saving}
                  onChange={(event) => setName(event.target.value)}
                  autoComplete="off"
                  autoFocus
                />
              </div>
            </div>

            {info.fields.map((field) => {
              const secret = field.name === 'secret';
              const visible = field.name === 'chatId' || (secret && secretVisible);
              return (
                <div className="form-group" key={`${kind}-${field.name}`}>
                  <label className="form-label" htmlFor={`channel-${field.name}`}>
                    {t(field.label)}
                    <InfoHint text={t(field.hint)} />
                  </label>
                  <div className="form-list-row">
                    <input
                      id={`channel-${field.name}`}
                      className="form-input"
                      type={visible ? 'text' : 'password'}
                      placeholder={keepsAccess ? t('Gespeichert. Leer lassen, um nichts zu ändern.') : field.placeholder}
                      value={access[field.name] ?? ''}
                      disabled={saving}
                      onChange={(event) => setAccess({ ...access, [field.name]: event.target.value })}
                      autoComplete="new-password"
                      spellCheck={false}
                    />
                    {secret && (
                      <button
                        className="btn btn-secondary"
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setAccess({ ...access, secret: `${suggestPassword()}${suggestPassword()}` });
                          setSecretVisible(true);
                        }}
                      >
                        <KeyRound size={16} strokeWidth={1.5} />
                        {t('Erzeugen')}
                      </button>
                    )}
                  </div>
                  {secret && secretVisible && (
                    <p className="form-hint">{t('Jetzt kopieren. Nach dem Speichern zeigt Tyto ihn nicht mehr.')}</p>
                  )}
                </div>
              );
            })}

            <div className="form-group">
              <div className="hapm-channel-events-head">
                <span className="form-label">
                  {t('Ereignisse')}
                  <InfoHint text={t('Die Auswahl gilt nur für diesen Kanal. Wozu eine Mail hinausgeht, steht im Reiter „Ereignisse“.')} />
                </span>
                <span className="hapm-inline-actions">
                  <button className="btn btn-ghost btn-sm" type="button" disabled={saving} onClick={() => setAll(true)}>
                    {t('Alle')}
                  </button>
                  <button className="btn btn-ghost btn-sm" type="button" disabled={saving} onClick={() => setAll(false)}>
                    {t('Keine')}
                  </button>
                </span>
              </div>
              <div className="hapm-channel-events">
                {groups.map((group) => (
                  <div key={group.title}>
                    <div className="form-section-title">{t(group.title)}</div>
                    <div className="hapm-switch-list">
                      {group.events.map((event) => (
                        <label className="hapm-switch-row" key={event.type}>
                          <span className="form-label">{t(event.label)}</span>
                          <span className="toggle-switch">
                            <input
                              type="checkbox"
                              checked={events.has(event.type)}
                              disabled={saving}
                              onChange={(change) => setEvent(event.type, change.target.checked)}
                            />
                            <span className="toggle-slider" />
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {missing && <FormHint tone="warning">{missing}</FormHint>}

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
              {t('Abbrechen')}
            </button>
            <button className="btn btn-primary" type="submit" disabled={saving || missing !== null}>
              {saving ? (
                <Loader2 size={16} strokeWidth={1.5} className="spin" />
              ) : channel ? (
                <Save size={16} strokeWidth={1.5} />
              ) : (
                <Plus size={16} strokeWidth={1.5} />
              )}
              {channel ? t('Speichern') : t('Anlegen')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
