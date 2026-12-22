'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Loader2, MapPin, Route, ShieldAlert, ShieldCheck, Undo2, X } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import { useConfirm } from '@/components/ConfirmDialog';
import CountryFlag from '@/components/CountryFlag';
import ErrorNote from '@/components/ErrorNote';
import { errorText } from '@/components/errorText';
import { startRun, subscribeRunFinished } from '@/components/runs/runs';
import { SkeletonRows } from '@/components/Skeleton';
import { useToast } from '@/components/Toast';
import { useMountedLoad } from '@/components/useMountedLoad';
import { useNow } from '@/components/useNow';
import { usePolling } from '@/components/usePolling';
import { countryName } from '@/lib/country-flags';
import { exceptionPath, FIXES, REJECTION_LABELS, type RejectionGroup } from '@/lib/haproxy/rejections';
import type { RejectionsView } from '@/lib/haproxy/rejections-read';
import { formatCount, formatRelative } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';

const POLL_MS = 30_000;

/** Wer zuletzt abgewiesen wurde, warum, und was sich dagegen tun lässt. */
export default function RejectionsPanel() {
  const { apiFetch } = useApp();
  const confirm = useConfirm();
  const { t, plural, locale } = useT();
  const now = useNow(60_000);
  const [data, setData] = useState<RejectionsView | null>(null);
  const [error, setError] = useState('');
  const [excepting, setExcepting] = useState<RejectionGroup | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/haproxy/shield/rejections');
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      setData(body.data as RejectionsView);
      setError('');
    } catch (err) {
      setError(errorText(err, t('Das Log ließ sich nicht auswerten.')));
    }
  }, [apiFetch, t]);

  useMountedLoad(load);
  usePolling(load, POLL_MS);
  useEffect(() => subscribeRunFinished((ref) => void (ref.kind === 'haproxy' && load())), [load]);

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

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <ShieldAlert size={16} strokeWidth={1.5} />
            {t('Zuletzt abgewiesen')}
            <InfoHint
              text={t(
                'Aus den letzten 20.000 Zeilen des Logs, je Adresse und Grund eine Zeile. War jemand zu Unrecht dabei, legen Sie daneben eine Ausnahme an.'
              )}
            />
          </h2>
          <p className="card-subtitle">{t('Wer nicht durchkam und warum.')}</p>
        </div>
      </div>
      {error && !data ? (
        <div className="alert alert-danger">
          <ErrorNote text={error} />
        </div>
      ) : !data ? (
        <SkeletonRows count={4} />
      ) : data.groups.length === 0 ? (
        <div className="empty-state">
          <ShieldCheck size={36} />
          <h3>{t('Niemand abgewiesen')}</h3>
          <p>{t('Im gelesenen Teil des Logs kam jeder durch.')}</p>
        </div>
      ) : (
        <ul className="reject-list">
          {data.groups.map((group) => {
            const fix = FIXES[group.kind];
            return (
              <li key={`${group.kind} ${group.ip}`}>
                <div className="reject-list__who">
                  <span className="mono">
                    {group.country && <CountryFlag code={group.country} title={countryName(group.country, locale)} />} {group.ip}
                  </span>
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
                      <span key={`${host}${path}`} title={`${host ?? ''}${path}`}>
                        {host}
                        {path}
                      </span>
                    ))}
                  </span>
                </div>
                <div className="reject-list__do">
                  {fix === 'exception' && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setExcepting(group)}>
                      <ShieldCheck size={14} />
                      {t('Ausnahme anlegen')}
                    </button>
                  )}
                  {fix === 'unblock' && group.match && (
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
      )}
      {excepting && <ExceptionDialog group={excepting} onClose={() => setExcepting(null)} />}
    </section>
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
    <div className="modal-overlay" onClick={(event) => event.target === event.currentTarget && !saving && onClose()}>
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
    </div>
  );
}
