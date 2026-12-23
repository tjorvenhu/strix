'use client';

import { useState } from 'react';
import { AlertTriangle, Check, FileCog, Loader2, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { useConfirm } from '@/components/ConfirmDialog';
import { errorText } from '@/components/errorText';
import Select from '@/components/Select';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { additions, directiveLabel, type BaseConfigDrift } from '@/lib/haproxy/base-config-diff';
import { BASE_SETTINGS, settingOf, TLS_VERSIONS, type BaseSetting, type BaseSettingKey, type BaseSettingsInput } from '@/lib/haproxy/base-settings';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import type { BaseConfigRow } from './BaseConfigPanel';

type Unit = '1' | '60' | '3600';
type Draft = { amount: string; unit: Unit } | { version: string };

const UNITS: { value: Unit; label: string }[] = [
  { value: '1', label: msgid('Sekunden') },
  { value: '60', label: msgid('Minuten') },
  { value: '3600', label: msgid('Stunden') },
];

const unitOf = (seconds: number): Unit => (seconds >= 3600 && seconds % 3600 === 0 ? '3600' : seconds >= 60 && seconds % 60 === 0 ? '60' : '1');

function toDraft(value: number | string): Draft {
  if (typeof value === 'string') return { version: value };
  const unit = unitOf(value);
  return { amount: String(value / Number(unit)), unit };
}

const fromDraft = (draft: Draft): number | string =>
  'version' in draft ? draft.version : draft.amount.trim() === '' ? NaN : Number(draft.amount) * Number(draft.unit);

const tlsLabel = (version: string) => version.replace(/^TLSv/, 'TLS ');

/**
 * Die Grundkonfiguration in einer Tabelle: zuerst die Werte, die sich anpassen lassen, darunter, was
 * sonst von den Empfehlungen abweicht, und was es nur in dieser Datei gibt. Jede Zeile steht einmal da.
 *
 * Eine Empfehlung zu übernehmen ist ein Klick mit Rückfrage. Ein eigener Wert gilt für jedes Ziel,
 * deshalb liegt vor dem Anpassen eine Warnung, die man bestätigen muss.
 */
export default function BaseSettingsCard({
  row,
  applying,
  onApply,
  onSaved,
  settled,
}: {
  row: BaseConfigRow;
  /** Was gerade übernommen wird, als IDs. */
  applying: readonly string[];
  onApply: (ids: string[]) => void;
  onSaved: (row: BaseConfigRow) => void;
  /** Nach einem Fehlschlag: liest den Stand neu und sagt, ob die Änderung trotzdem dasteht. */
  settled: (err: unknown, done: (now: BaseConfigRow) => boolean) => Promise<boolean>;
}) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t, plural } = useT();
  const [drafts, setDrafts] = useState<Partial<Record<BaseSettingKey, Draft>> | null>(null);
  const [saving, setSaving] = useState(false);

  function show(value: number | string | null): string {
    if (value === null) return t('Nicht gesetzt');
    if (typeof value === 'string') return tlsLabel(value);
    const unit = unitOf(value);
    const count = value / Number(unit);
    if (unit === '3600') return plural(count, { one: '{count} Stunde', other: '{count} Stunden' });
    if (unit === '60') return plural(count, { one: '{count} Minute', other: '{count} Minuten' });
    return plural(count, { one: '{count} Sekunde', other: '{count} Sekunden' });
  }

  const editing = drafts !== null;
  const busy = applying.length > 0;
  const drifts = row.diff?.drifts ?? [];
  /** Was fehlt, ganz oder als Teil einer Zeile. Einen eigenen Wert überschreibt „Alle“ nicht. */
  const missing = drifts.filter((drift) => drift.kind === 'missing' || additions(drift) !== null);
  /** Was keine der Einstellungen oben zeigt. Zeilen, die es nur hier gibt, zuletzt. */
  const others = drifts.filter((drift) => settingOf(drift) === null).sort((a, b) => Number(a.kind === 'extra') - Number(b.kind === 'extra'));
  const applyButton = (drift: BaseConfigDrift | undefined) =>
    drift && !editing && (
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => onApply([drift.id])} disabled={busy}>
        {applying.includes(drift.id) ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
        {t('Übernehmen')}
      </button>
    );
  const draftOf = (setting: BaseSetting): Draft => drafts?.[setting.key] ?? toDraft(setting.value ?? setting.recommended);
  const nextOf = (setting: BaseSetting) => fromDraft(draftOf(setting));
  const put = (key: BaseSettingKey, draft: Draft) => setDrafts((current) => ({ ...current, [key]: draft }));

  function problem(setting: BaseSetting): string | null {
    const spec = BASE_SETTINGS.find((entry) => entry.key === setting.key)!;
    const value = nextOf(setting);
    if (typeof value === 'string') return null;
    return Number.isInteger(value) && value >= spec.min && value <= spec.max
      ? null
      : t('Erlaubt sind {min} bis {max}.', { min: show(spec.min), max: show(spec.max) });
  }

  // Nur, was jemand angefasst hat: eine fehlende Zeile entsteht nicht nebenbei.
  const changed = row.settings.filter((setting) => drafts?.[setting.key] !== undefined && nextOf(setting) !== setting.value);
  const invalid = changed.some((setting) => problem(setting) !== null);

  async function start() {
    const ok = await confirm({
      variant: 'danger',
      title: t('Grundkonfiguration wirklich anpassen?'),
      message: t(
        'Diese Werte sind Best Practice und passen für fast jeden Server. Ändern Sie sie nur im dringenden Fall, etwa wenn ein Ziel nachweislich länger zum Antworten braucht. Jede Änderung gilt sofort für alle Websites. Ein falscher Wert kann sie langsam oder unerreichbar machen.'
      ),
      checkboxLabel: t('Ich weiß, was ich ändere'),
      checkboxRequired: true,
      confirmLabel: t('Trotzdem anpassen'),
    });
    if (ok) setDrafts({});
  }

  async function save() {
    setSaving(true);
    try {
      const values = Object.fromEntries(changed.map((setting) => [setting.key, nextOf(setting)])) as BaseSettingsInput;
      const res = await apiFetch('/api/haproxy/base-config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId: row.$id, values }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || t('Der Vorgang ist fehlgeschlagen.'));
      const failed = (data.data.steps as { label: string; ok: boolean; detail?: string }[]).find((step) => !step.ok);
      onSaved({ ...row, diff: data.data.diff, settings: data.data.settings, error: null });
      if (failed) throw new Error(`${t(failed.label)}: ${failed.detail ? t(failed.detail) : t('fehlgeschlagen')}`);
      setDrafts(null);
      notify({ variant: 'success', title: t('Grundkonfiguration'), message: t('Gespeichert. Die Werte gelten ab sofort für alle Ziele.') });
    } catch (err) {
      const wanted = changed.map((setting) => ({ key: setting.key, value: nextOf(setting) }));
      if (await settled(err, (now) => wanted.every(({ key, value }) => now.settings.find((entry) => entry.key === key)?.value === value))) {
        setDrafts(null);
        notify({ variant: 'success', title: t('Grundkonfiguration'), message: t('Gespeichert. Die Werte gelten ab sofort für alle Ziele.') });
        return;
      }
      notify({
        variant: 'error',
        title: t('Speichern fehlgeschlagen'),
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="table-wrap sys-block base-settings">
      <div className="base-settings__head">
        <div>
          <h2 className="card-title">
            <FileCog size={16} />
            {t('Grundkonfiguration')}
            <InfoHint text={t('Strix richtet HAProxy mit diesen Werten ein. Sie sind auf Sicherheit und Tempo abgestimmt und gelten für jedes Ziel.')} />
          </h2>
          <p className="card-subtitle">{t('Gilt für alle Ziele.')}</p>
        </div>
        {editing ? (
          <div className="base-settings__actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDrafts(null)} disabled={saving}>
              {t('Abbrechen')}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={saving || changed.length === 0 || invalid}>
              {saving ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
              {t('Speichern')}
            </button>
          </div>
        ) : (
          <div className="base-settings__actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={start} disabled={busy}>
              <SlidersHorizontal size={15} />
              {t('Anpassen')}
            </button>
            {missing.length > 1 && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onApply(missing.map((drift) => drift.id))} disabled={busy}>
                {applying.length > 1 ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
                {t('Alle fehlenden übernehmen')}
              </button>
            )}
          </div>
        )}
      </div>

      {editing && (
        <div className="base-settings__warning" data-fold>
          <div className="alert alert-warning">
            <AlertTriangle size={16} />
            <span>{t('Die Empfehlungen sind Best Practice. Ändern Sie nur, was ein konkretes Problem löst.')}</span>
          </div>
        </div>
      )}

      <table className="table table-cards">
        <thead>
          <tr>
            <th>{t('Einstellung')}</th>
            <th>{t('Wert')}</th>
            <th>{t('Empfehlung')}</th>
            <th aria-label={t('Aktionen')} />
          </tr>
        </thead>
        <tbody>
          {row.settings.map((setting) => {
            const spec = BASE_SETTINGS.find((entry) => entry.key === setting.key)!;
            const draft = draftOf(setting);
            const label = t(spec.label);
            const value = editing ? nextOf(setting) : setting.value;
            const wrong = editing && drafts?.[setting.key] ? problem(setting) : null;
            return (
              <tr key={setting.key}>
                <td data-label="primary">
                  <strong>{label}</strong>
                  <div className="detail-sub">{t(spec.hint)}</div>
                </td>
                <td data-label={t('Wert')}>
                  {!editing ? (
                    <span className={setting.value === setting.recommended ? undefined : 'base-settings__own'}>{show(setting.value)}</span>
                  ) : 'version' in draft ? (
                    <Select
                      value={draft.version}
                      onChange={(version) => put(setting.key, { version })}
                      options={TLS_VERSIONS.map((version) => ({ value: version as string, label: tlsLabel(version) }))}
                      disabled={saving}
                    />
                  ) : (
                    <>
                      <span className="base-settings__field">
                        <input
                          className="form-input"
                          inputMode="numeric"
                          value={draft.amount}
                          onChange={(event) => put(setting.key, { ...draft, amount: event.target.value.replace(/\D/g, '').slice(0, 6) })}
                          aria-label={label}
                          aria-invalid={wrong !== null}
                          disabled={saving}
                        />
                        <Select<Unit>
                          value={draft.unit}
                          onChange={(unit) => put(setting.key, { ...draft, unit })}
                          options={UNITS.map((unit) => ({ value: unit.value, label: t(unit.label) }))}
                          disabled={saving}
                        />
                      </span>
                      {wrong && <span className="form-hint is-error">{wrong}</span>}
                    </>
                  )}
                </td>
                <td data-label={t('Empfehlung')}>
                  {value === setting.recommended ? (
                    <span className="badge-status badge-success">
                      <Check size={12} />
                      {t('Wie empfohlen')}
                    </span>
                  ) : editing ? (
                    <button type="button" className="text-action" onClick={() => put(setting.key, toDraft(setting.recommended))} disabled={saving}>
                      <RotateCcw size={14} />
                      {t('Zurück auf {value}', { value: show(setting.recommended) })}
                    </button>
                  ) : (
                    <span className="badge-status badge-warning">
                      {t(setting.value === null ? 'Fehlt, empfohlen: {value}' : 'Angepasst, empfohlen: {value}', { value: show(setting.recommended) })}
                    </span>
                  )}
                </td>
                <td data-label="actions">
                  <div className="actions strix-actions-end">{applyButton(drifts.find((drift) => settingOf(drift) === setting.key))}</div>
                </td>
              </tr>
            );
          })}
          {others.map((drift) => {
            const label = directiveLabel(drift);
            const added = additions(drift);
            return (
              <tr key={drift.id}>
                <td data-label="primary">
                  <span className="base-settings__name">
                    {label ? <strong>{t(label)}</strong> : <span className="mono">{drift.proposed ?? drift.current}</span>}
                    {drift.hint && <InfoHint text={t(drift.hint)} />}
                  </span>
                  {label && <div className="detail-sub mono">{drift.proposed ?? drift.current}</div>}
                </td>
                <td data-label={t('Wert')}>
                  {added ? (
                    <>
                      {t('Fehlt:')} <span className="mono">{added.join(' ')}</span>
                    </>
                  ) : drift.kind === 'changed' ? <span className="mono">{drift.current}</span> : drift.kind === 'missing' ? t('Nicht gesetzt') : t('Gesetzt')}
                </td>
                <td data-label={t('Empfehlung')}>
                  {drift.kind === 'extra' ? (
                    <span className="badge-status badge-neutral">{t('Nur hier, bleibt stehen')}</span>
                  ) : (
                    <span className="badge-status badge-warning">{drift.kind === 'missing' ? t('Fehlt') : added ? t('Unvollständig') : t('Weicht ab')}</span>
                  )}
                </td>
                <td data-label="actions">
                  <div className="actions strix-actions-end">{applyButton(drift.kind === 'extra' ? undefined : drift)}</div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
