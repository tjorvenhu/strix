'use client';

import { useState, type FormEvent } from 'react';
import { Archive, Database } from 'lucide-react';
import SaveButton from '@/components/SaveButton';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { formatCount, formatDate } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import AccessLock from '@/components/AccessLock';
import KvRow from '@/ui/tool/KvRow';
// Nur der Typ: die Datei dahinter erreicht `lib/db`.
import type { AuditOverview } from '@/lib/audit-log/actions';

/** Der Reiter „Aufbewahrung": wie lange Einträge bleiben, und wie viele es gerade sind. */

interface Props {
  overview: AuditOverview;
  /** Die getippte Zahl, `null` solange nichts geändert ist. Liegt in der Seite, wie die anderen Entwürfe. */
  draft: string | null;
  setDraft: (draft: string | null) => void;
  save: (patch: Record<string, unknown>) => Promise<AuditOverview>;
}

export default function RetentionView({ overview, draft, setDraft, save }: Props) {
  const { t, plural, locale } = useT();
  const { notify } = useToast();
  const confirm = useConfirm();
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const current = overview.settings.retentionDays;
  const { retentionMin, retentionMax } = overview.limits;
  const value = draft ?? String(current);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFormError('');
    const days = Number(value);
    if (!Number.isInteger(days) || days < retentionMin || days > retentionMax) {
      setFormError(t('Zwischen {min} und {max} Tagen.', { min: retentionMin, max: retentionMax }));
      return;
    }
    // Kürzer heißt: beim nächsten Aufräumen verschwinden Einträge für immer.
    if (days < current) {
      const confirmed = await confirm({
        title: t('Aufbewahrung verkürzen?'),
        message: t('Einträge, die älter als {days} Tage sind, entfernt Strix beim nächsten täglichen Aufräumen. Sie lassen sich nicht zurückholen.', { days }),
        confirmLabel: t('Verkürzen'),
        variant: 'warning',
      });
      if (!confirmed) return;
    }
    setSaving(true);
    try {
      await save({ retentionDays: days });
      setDraft(null);
      notify({
        variant: 'success',
        message: plural(days, {
          one: 'Das Protokoll wird einen Tag aufgehoben.',
          other: 'Das Protokoll wird {count} Tage aufgehoben.',
        }),
      });
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: t('Speichern fehlgeschlagen'),
        message: errorText(err, t('Die Aufbewahrung ließ sich nicht speichern.')),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <AccessLock action="PATCH /api/audit/settings">
      <div className="strix-fit">
        <div className="strix-main-side sys-block">
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">
                  <Archive size={17} />
                  {t('Aufbewahrung')}
                  <InfoHint text={t('Einmal am Tag entfernt Strix, was älter ist. Was bis dahin an ein SIEM weitergeleitet oder exportiert wurde, bleibt dort erhalten.')} />
                </h2>
                <p className="card-subtitle">{t('Wie lange ein Eintrag im Protokoll bleibt.')}</p>
              </div>
            </div>

            <form className="card-body" onSubmit={submit}>
              {formError && <div className="alert alert-danger">{formError}</div>}
              <div className="form-group">
                <label className="form-label" htmlFor="audit-retention">{t('Tage')}</label>
                <input
                  id="audit-retention"
                  className="form-input"
                  type="text"
                  inputMode="numeric"
                  value={value}
                  disabled={saving}
                  onChange={(event) => setDraft(event.target.value.replace(/\D/g, '').slice(0, 4))}
                  autoComplete="off"
                />
                <p className="form-hint">{t('Zwischen {min} und {max} Tagen.', { min: retentionMin, max: retentionMax })}</p>
              </div>
              <div className="strix-form-actions">
                <SaveButton saving={saving} disabled={draft === null || draft === String(current)} />
              </div>
            </form>
          </div>

          <div className="strix-side">
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">
                  <Database size={17} />
                  {t('Bestand')}
                </h2>
              </div>
              <div className="dash-kv">
                <KvRow label={t('Einträge')} value={formatCount(locale, overview.totals.count)} />
                <KvRow
                  label={t('Ältester Eintrag')}
                  value={overview.totals.oldest ? formatDate(locale, overview.totals.oldest) : t('Noch keiner')}
                  tone={overview.totals.oldest ? undefined : 'muted'}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </AccessLock>
  );
}
