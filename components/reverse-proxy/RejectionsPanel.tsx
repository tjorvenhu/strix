'use client';

import { useState, type CSSProperties, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { FileX, Loader2, MapPin, Route, ShieldAlert, ShieldCheck, Undo2, X } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useAllowed } from '@/components/useAllowed';
import { useConfirm } from '@/components/ConfirmDialog';
import ErrorNote from '@/components/ErrorNote';
import { errorText } from '@/components/errorText';
import { AddressButton } from '@/components/DetailLinks';
import RejectionSummary, { rejectionPeriod } from '@/components/reverse-proxy/RejectionSummary';
import { useRejections } from '@/components/reverse-proxy/useRejections';
import { startRun } from '@/components/runs/runs';
import { SkeletonRows } from '@/components/Skeleton';
import { useToast } from '@/components/Toast';
import { useNow } from '@/components/useNow';
import { countryName } from '@/lib/country-flags';
import { exceptionPath, FIXES, REJECTION_LABELS, type RejectionGroup, type RejectionKind } from '@/lib/haproxy/rejections';
import { formatCount, formatRelative } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import SearchField from '@/ui/tool/SearchField';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { Overlay } from '@/ui/tool/Overlay';

/** Wer abgewiesen wurde, warum, und was sich dagegen tun lässt. */
export default function RejectionsPanel() {
  const { apiFetch } = useApp();
  const confirm = useConfirm();
  const { t, plural, locale } = useT();
  const allowed = useAllowed();
  const now = useNow(60_000);
  const params = useSearchParams();
  const { data, error } = useRejections();
  const [excepting, setExcepting] = useState<RejectionGroup | null>(null);
  const [query, setQuery] = useState('');
  // Aus der Übersicht kommt der Grund mit, auf den jemand dort geklickt hat.
  const [kind, setKind] = useState<RejectionKind | null>(() => {
    const wanted = params.get('grund');
    return wanted && Object.hasOwn(REJECTION_LABELS, wanted) ? (wanted as RejectionKind) : null;
  });

  function pickKind(next: RejectionKind | null) {
    setKind(next);
    // Sonst stellte ein Neuladen den Grund aus der Adresse wieder ein.
    const url = new URL(window.location.href);
    if (!url.searchParams.has('grund')) return;
    url.searchParams.delete('grund');
    window.history.replaceState(window.history.state, '', url);
  }

  const needle = query.trim().toLowerCase();
  const shown = (data?.groups ?? []).filter(
    (group) =>
      (!kind || group.kind === kind) &&
      (!needle ||
        [group.ip, group.country ? countryName(group.country, locale) : '', ...group.paths.map(({ host, path }) => `${host ?? ''}${path}`)]
          .join(' ')
          .toLowerCase()
          .includes(needle))
  );

  function unblock(group: RejectionGroup) {
    const country = group.kind === 'blocked-country';
    const name = country ? countryName(group.match ?? '', locale) : (group.match ?? group.ip);
    void confirm({
      title: t('{name} wieder zulassen?', { name }),
      message: t('Alle Websites sind von dort wieder erreichbar.'),
      confirmLabel: t('Zulassen'),
      variant: 'warning',
      onConfirm: async () => {
        const res = await apiFetch('/api/haproxy/blocks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [country ? 'country' : 'ip']: group.match, blocked: false }),
        });
        const body = await res.json();
        if (!res.ok || !body.success) throw new Error(body.error);
        startRun({ kind: 'haproxy', id: body.data.runId as string, label: t('{name} zulassen', { name }) });
      },
    });
  }

  if (!data) {
    return (
      <section className="card">
        {error ? (
          <div className="alert alert-danger">
            <ErrorNote text={error} />
          </div>
        ) : (
          <SkeletonRows count={4} />
        )}
      </section>
    );
  }

  if (data.scanned === 0) {
    return (
      <section className="card">
        <div className="empty-state">
          <FileX size={40} />
          <h3>{t('Es gibt kein Log zum Auswerten')}</h3>
          <p>{t('Im Log von HAProxy steht noch keine Zeile. Ob jemand abgewiesen wurde, ist deshalb unbekannt.')}</p>
        </div>
      </section>
    );
  }

  if (data.total === 0) {
    return (
      <section className="card">
        <div className="empty-state">
          <ShieldCheck size={40} />
          <h3>{t('Niemand abgewiesen')}</h3>
          <p>{data.complete ? t('In den letzten 24 Stunden kam jeder durch.') : rejectionPeriod(data, t, locale)}</p>
        </div>
      </section>
    );
  }

  return (
    <div className="strix-stack">
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <ShieldAlert size={17} />
              {t('Abgewiesen')}
              <InfoHint
                text={t(
                  'Gezählt wird, was HAProxy selbst ablehnte. Nicht dabei sind Aufrufe unbekannter Domains und Seiten zur Anmeldung.'
                )}
              />
            </h2>
            <p className="card-subtitle">{rejectionPeriod(data, t, locale)}</p>
          </div>
        </div>
        <RejectionSummary data={data} onReason={(next) => pickKind(kind === next ? null : next)} />
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              {t('Wer und warum')}
              <InfoHint
                text={t(
                  'Je Adresse und Grund eine Zeile. Ein Klick auf die Adresse zeigt alles, was sie aufgerufen hat. War jemand zu Unrecht dabei, legen Sie daneben eine Ausnahme an.'
                )}
              />
            </h2>
          </div>
          <div className="reject-tools">
            {kind && (
              <button type="button" className="sheet__chip" onClick={() => pickKind(null)} aria-label={t('Filter aufheben')}>
                {t(REJECTION_LABELS[kind])}
                <X size={12} />
              </button>
            )}
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder={t('Adresse, Land oder Seite')}
              label={t('Abgewiesene durchsuchen')}
            />
          </div>
        </div>
        {shown.length === 0 && <p className="form-hint">{t('Dazu gibt es keinen Eintrag.')}</p>}
        {/* Ein anderer Filter ist eine andere Liste: sie fährt neu ein. */}
        <ul className="reject-list" key={kind ?? 'alle'}>
          {shown.map((group, index) => {
            const fix = FIXES[group.kind];
            return (
              <li key={`${group.kind} ${group.ip}`} style={{ '--i': Math.min(index, 12) } as CSSProperties}>
                <div className="reject-list__who">
                  <AddressButton ip={group.ip} country={group.country} />
                  <span className="reject-list__meta">
                    {plural(group.count, { one: '1 Anfrage', other: '{count} Anfragen' }, { count: formatCount(locale, group.count) })}
                    {group.last && `, ${formatRelative(locale, now, group.last)}`}
                  </span>
                </div>
                <div className="reject-list__why">
                  <span className="badge-status badge-warning">{t(REJECTION_LABELS[group.kind])}</span>
                  {group.kind === 'pattern' && group.match && <span className="mono reject-list__match">{group.match}</span>}
                  <span className="reject-list__paths mono">
                    {group.paths.map(({ host, path }) => (
                      <span key={`${host}${path}`} data-tooltip={`${host ?? ''}${path}`} data-tooltip-cut>
                        {host}
                        {path}
                      </span>
                    ))}
                  </span>
                </div>
                <div className="reject-list__do">
                  {fix === 'exception' && allowed('POST /api/haproxy/shield/exceptions') && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setExcepting(group)}>
                      <ShieldCheck size={14} />
                      {t('Ausnahme anlegen')}
                    </button>
                  )}
                  {fix === 'unblock' && group.match && allowed('POST /api/haproxy/blocks') && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => unblock(group)}>
                      <Undo2 size={14} />
                      {t('Zulassen')}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      {excepting && <ExceptionDialog group={excepting} onClose={() => setExcepting(null)} />}
    </div>
  );
}

/** Was künftig ungeprüft durchkommt: dieser Pfad für alle, oder diese Adresse überall. */
function ExceptionDialog({ group, onClose }: { group: RejectionGroup; onClose: () => void }) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  // Eine Sperrliste oder eine Sperre auf Zeit trifft die Adresse, egal wohin sie will.
  const byPath = group.kind === 'pattern' || group.kind === 'bot';
  const suggested = byPath ? (group.paths.map((entry) => exceptionPath(entry.path)).find(Boolean) ?? '') : '';
  const [mode, setMode] = useState<'path' | 'ip'>(suggested ? 'path' : 'ip');
  const [path, setPath] = useState(suggested);
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/haproxy/shield/exceptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'path' ? { path } : { ip: group.ip }),
      });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      startRun({ kind: 'haproxy', id: body.data.runId as string, label: t('Ausnahme für {name}', { name: mode === 'path' ? path : group.ip }) });
      onClose();
    } catch (err) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Unbekannter Fehler.')) });
      setSaving(false);
    }
  }

  return (
    <Overlay onDismiss={() => !saving && onClose()}>
      <form className="modal" onSubmit={save}>
        <div className="modal-header">
          <h2 className="modal-title">{t('Ausnahme anlegen')}</h2>
          <button type="button" className="modal-close" onClick={onClose} disabled={saving} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          <div className="kind-grid strix-mode" role="radiogroup" aria-label={t('Ausnahme anlegen')}>
            {byPath && (
              <button type="button" role="radio" aria-checked={mode === 'path'} className={`kind-card${mode === 'path' ? ' active' : ''}`} onClick={() => setMode('path')}>
                <span className="kind-card-icon">
                  <Route size={18} />
                </span>
                <span className="kind-card-text">
                  <span className="kind-card-title">{t('Diesen Pfad')}</span>
                  <span className="kind-card-sub">{t('Wird für niemanden mehr geprüft, auf allen Websites.')}</span>
                </span>
              </button>
            )}
            <button type="button" role="radio" aria-checked={mode === 'ip'} className={`kind-card${mode === 'ip' ? ' active' : ''}`} onClick={() => setMode('ip')}>
              <span className="kind-card-icon">
                <MapPin size={18} />
              </span>
              <span className="kind-card-text">
                <span className="kind-card-title">{t('Diese Adresse')}</span>
                <span className="kind-card-sub">
                  <span className="mono">{group.ip}</span> {t('wird nirgends mehr geprüft.')}
                </span>
              </span>
            </button>
          </div>
          {mode === 'path' && (
            <div className="form-group">
              <label className="form-label" htmlFor="exception-path">
                {t('Anfang des Pfads')}
              </label>
              <input id="exception-path" className="form-input mono" required value={path} onChange={(event) => setPath(event.target.value)} placeholder="/api/webhook" autoComplete="off" spellCheck={false} />
              <span className="form-hint">{t('Alles, was so beginnt, ist ausgenommen.')}</span>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            {t('Abbrechen')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || (mode === 'path' && !path.trim())}>
            {saving ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />}
            {t('Ausnahme anlegen')}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
