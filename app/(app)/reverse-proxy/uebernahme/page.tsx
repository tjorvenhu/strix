'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Copy, Loader2, PackageOpen, Trash2, Upload } from 'lucide-react';
import '../../../logs.css';
import ErrorNote from '@/components/ErrorNote';
import PageHeading from '@/components/PageHeading';
import { useApp } from '@/components/AppShell';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { SkeletonRows } from '@/components/Skeleton';
import { useMountedLoad } from '@/components/useMountedLoad';
import ConfigDiff from '@/components/reverse-proxy/ConfigDiff';
import { startRun, subscribeRunFinished } from '@/components/runs/runs';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { formatBytes, formatDate, msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
// Nur Typen: die Datei dahinter erreicht `lib/db` und `lib/docker`.
import type { TakeoverOverview, TakeoverPreview } from '@/lib/takeover';

/**
 * Ein HAProxy vom Host als Ganzes übernehmen (docs/reverse-proxy.md, „Ein HAProxy vom Host übernehmen“).
 *
 * Archiv hochladen, Vorschau ansehen, übernehmen. Die Vorschau rechnet der Server aus dem Archiv
 * und dem, was jetzt hier steht. Beim Übernehmen schickt die Seite nur ihren Fingerabdruck.
 */

const COMMAND = 'sudo tar -czhf haproxy-takeover.tar.gz -C / etc/haproxy root/.acme.sh';

const RENEWAL: Record<TakeoverPreview['certificates'][number]['renewal'], { label: string; tone: string }> = {
  http: { label: msgid('Erneuert Strix'), tone: 'badge-success' },
  dns: { label: msgid('Erneuert Strix'), tone: 'badge-success' },
  blocked: { label: msgid('Erneuern geht noch nicht'), tone: 'badge-warning' },
  none: { label: msgid('Erneuert niemand'), tone: 'badge-warning' },
};

export default function TakeoverPage() {
  const { apiFetch } = useApp();
  const confirm = useConfirm();
  const { notify } = useToast();
  const { t, plural, locale } = useT();
  const fileInput = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<TakeoverOverview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'upload' | 'start' | 'discard' | null>(null);
  /** `null`: noch nicht entschieden, es gilt der Vorschlag. */
  const [trialChoice, setTrial] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    try {
      const body = await apiFetch('/api/haproxy/takeover', { cache: 'no-store' }).then((res) => res.json());
      if (!body.success) throw new Error(body.error);
      setData(body.data as TakeoverOverview);
      setError('');
    } catch (err: unknown) {
      setError(errorText(err, t('Die Übernahme konnte nicht geladen werden.')));
    }
  }, [apiFetch, t]);
  useMountedLoad(load);
  useEffect(
    () =>
      subscribeRunFinished((run) => {
        if (run.kind === 'haproxy') void load();
      }),
    [load]
  );

  async function send(url: string, init: RequestInit, label: NonNullable<typeof busy>, failed: string) {
    setBusy(label);
    try {
      const body = await apiFetch(url, init).then((res) => res.json());
      if (!body.success) throw new Error(body.error);
      return body as { data: unknown };
    } catch (err: unknown) {
      notify({
        variant: 'error',
        title: failed,
        message: errorText(err, t('Strix hat nicht geantwortet. Bitte versuchen Sie es erneut.')),
      });
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function upload(file: File) {
    if (data && file.size > data.maxBytes) {
      notify({
        variant: 'error',
        title: file.name,
        message: t('Das Archiv ist größer als {max}. Für Konfiguration und Zertifikate ist das zu viel.', {
          max: formatBytes(locale, data.maxBytes),
        }),
      });
      return;
    }
    const body = await send(
      `/api/haproxy/takeover/upload?name=${encodeURIComponent(file.name)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/gzip' }, body: file },
      'upload',
      t('Hochladen fehlgeschlagen')
    );
    if (!body) return;
    setTrial(null);
    setData(body.data as TakeoverOverview);
  }

  async function discard() {
    if (await send('/api/haproxy/takeover', { method: 'DELETE' }, 'discard', t('Verwerfen fehlgeschlagen'))) await load();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(COMMAND);
      notify({ message: t('Kopiert'), variant: 'success' });
    } catch {
      notify({ message: t('Kopieren nicht möglich. Bitte von Hand markieren.'), variant: 'error' });
    }
  }

  const preview = data?.preview ?? null;
  const busyPorts = preview?.trial.busy ?? [];
  const canTry = (preview?.trial.ports.length ?? 0) > 0;
  const trial = canTry && (trialChoice ?? busyPorts.length > 0);

  async function start() {
    if (!preview) return;
    const ok = await confirm({
      title: t('HAProxy übernehmen?'),
      message: [
        t('Konfiguration und Zertifikate aus dem Archiv ersetzen die hiesige Konfiguration. Zertifikate werden keine beantragt.'),
        ...(preview.replaced.length > 0 ? [t('Diese Einträge fallen weg: {ids}.', { ids: preview.replaced.join(', ') })] : []),
        t('Scheitert ein Schritt, gilt wieder der Stand von jetzt.'),
      ].join(' '),
      confirmLabel: t('Übernehmen'),
      variant: 'warning',
    });
    if (!ok) return;
    const body = await send(
      '/api/haproxy/takeover',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: preview.archive.id, fingerprint: preview.fingerprint, trial }),
      },
      'start',
      t('Übernahme nicht gestartet')
    );
    if (body) startRun({ kind: 'haproxy', id: (body.data as { runId: string }).runId, label: 'HAProxy' });
  }

  return (
    <>
      <div className="page-header">
        <div>
          <PageHeading title={t('HAProxy vom Host übernehmen')} back={{ label: t('Ziele'), href: '/reverse-proxy' }} />
          <p className="page-subtitle">{t('Konfiguration und Zertifikate eines HAProxy, das schon läuft.')}</p>
        </div>
      </div>

      <div className="card sys-block">
        <div className="card-header">
          <h2 className="card-title">
            {t('Archiv')}
            <InfoHint
              text={t(
                'Der Befehl liest nur, das alte HAProxy läuft weiter. Liegt acme.sh woanders als unter /root/.acme.sh, tragen Sie diesen Ordner ein, ohne den ersten Schrägstrich. Zertifikate ohne acme.sh kommen ebenfalls mit, Strix erneuert sie aber nicht.'
              )}
            />
          </h2>
        </div>
        <div className="card-body">
          <p className="form-hint">
            {t('Auf dem alten Server ausführen und die Datei hier hochladen.')} {t('Sie enthält private Schlüssel.')}
          </p>
          <div className="form-list-row mcp-snippet">
            <pre className="code-block">{COMMAND}</pre>
            <button
              type="button"
              className="btn btn-secondary btn-icon"
              data-tooltip={t('Kopieren')}
              aria-label={t('Kopieren')}
              onClick={() => void copy()}
            >
              <Copy size={16} />
            </button>
          </div>
          <div className="strix-inline-actions">
            <button
              type="button"
              className={preview ? 'btn btn-secondary' : 'btn btn-primary'}
              disabled={busy !== null || !data}
              onClick={() => fileInput.current?.click()}
            >
              {busy === 'upload' ? <Loader2 size={16} className="spin" /> : <Upload size={16} />}
              {t('Archiv hochladen')}
            </button>
            {(preview || data?.error) && (
              <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => void discard()}>
                {busy === 'discard' ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />}
                {t('Verwerfen')}
              </button>
            )}
            {preview && (
              <span className="form-hint">
                {preview.archive.name} ({formatBytes(locale, preview.archive.sizeBytes)})
              </span>
            )}
            <input
              ref={fileInput}
              type="file"
              accept=".gz,.tgz,application/gzip"
              style={{ display: 'none' }}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void upload(file);
              }}
            />
          </div>
        </div>
      </div>

      {(error || data?.error) && <div className="alert alert-danger sys-block"><ErrorNote text={error || data!.error!} /></div>}
      {!data && !error && <SkeletonRows count={3} />}

      {preview && (
        <>
          {preview.blockers.map((text) => (
            <div key={text} className="alert alert-danger sys-block">{text}</div>
          ))}
          {!preview.check.ok && <pre className="run-log sys-block">{preview.check.detail}</pre>}
          {preview.missing.length > 0 && (
            <div className="alert alert-warning sys-block">
              {t('Im Archiv fehlen Dateien, die in der Konfiguration stehen: {files}. Nehmen Sie sie in den Befehl auf, falls HAProxy sie braucht.', {
                files: preview.missing.map(({ path, line }) => t('{path} (Zeile {line})', { path, line })).join(', '),
              })}
            </div>
          )}
          {preview.replaced.length > 0 && (
            <div className="alert alert-warning sys-block">
              {t('Diese Einträge gibt es hier schon, im Archiv nicht. Sie fallen weg: {ids}.', { ids: preview.replaced.join(', ') })}
            </div>
          )}
          {preview.uncovered.length > 0 && (
            <div className="alert alert-warning sys-block">
              {t('Für diese Domains kommt kein gültiges Zertifikat mit: {domains}.', { domains: preview.uncovered.join(', ') })}
            </div>
          )}

          <Notes title={t('Was bleibt und was Sie wissen sollten')} entries={preview.notes} />
          <Notes title={t('Was Strix anpasst')} entries={preview.changed} />

          <div className="sys-block">
            <div className="section-header">
              <h2 className="section-title">
                {t('Einträge')}
                <span className="section-count">{preview.targets.length}</span>
              </h2>
            </div>
            <div className="table-wrap">
              <table className="table table-cards">
                <thead>
                  <tr>
                    <th>{t('Kennung')}</th>
                    <th>{t('Domains bzw. Port')}</th>
                    <th>{t('Nach der Übernahme')}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.targets.map((target) => (
                    <tr key={target.id}>
                      <td data-label="primary"><code>{target.id}</code></td>
                      <td data-label={t('Domains bzw. Port')}>{target.label}</td>
                      <td data-label={t('Nach der Übernahme')}>
                        <span className={`badge-status ${target.editable ? 'badge-success' : 'badge-neutral'}`}>
                          {target.editable ? t('Bearbeitbar') : t('Nur lesbar')}
                        </span>
                        {target.extras.slice(0, 5).map((extra, index) => (
                          <div key={index}><code>{t(extra)}</code></div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="sys-block">
            <div className="section-header">
              <h2 className="section-title">
                {t('Zertifikate')}
                <span className="section-count">{preview.certificates.length}</span>
              </h2>
            </div>
            <div className="table-wrap">
              <table className="table table-cards">
                <thead>
                  <tr>
                    <th>{t('Domains')}</th>
                    <th>{t('Gültig bis')}</th>
                    <th>{t('Erneuerung')}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.certificates.map((cert) => (
                    <tr key={cert.mainDomain}>
                      <td data-label="primary">{cert.domains.join(', ')}</td>
                      <td data-label={t('Gültig bis')}>{cert.notAfter ? formatDate(locale, cert.notAfter) : t('unbekannt')}</td>
                      <td data-label={t('Erneuerung')}>
                        <span className={`badge-status ${RENEWAL[cert.renewal].tone}`}>{t(RENEWAL[cert.renewal].label)}</span>
                        {cert.reason && <div>{cert.reason}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <DiffBlock preview={preview} />

          <div className="card sys-block">
            <div className="card-header">
              <h2 className="card-title">{t('Übernehmen')}</h2>
            </div>
            <div className="card-body">
              {canTry && (
                <div className="form-subsection-head">
                  <div>
                    <div className="form-label-row">
                      <div className="form-section-title">{t('Zuerst zur Probe auf anderen Ports')}</div>
                      <InfoHint
                        text={t(
                          'So läuft das alte HAProxy ungestört weiter, und Sie können jedes Ziel vorher prüfen. Auf die eigentlichen Ports stellen Sie danach unter „Ziele“ um.'
                        )}
                      />
                    </div>
                    <div className="form-section-sub">
                      {preview.trial.ports.map(({ port, trial: other }) => t('{trial} statt {port}', { trial: other, port })).join(', ')}
                    </div>
                  </div>
                  <label className="toggle-switch">
                    <input
                      type="checkbox"
                      checked={trial}
                      disabled={busy !== null}
                      onChange={(event) => setTrial(event.target.checked)}
                      aria-label={t('Zuerst zur Probe auf anderen Ports')}
                    />
                    <span className="toggle-slider" />
                  </label>
                </div>
              )}
              {!trial && busyPorts.length > 0 && (
                <div className="alert alert-warning">
                  {t('Auf Port {ports} lauscht auf diesem Server schon etwas. Ohne Probe nimmt HAProxy dort sofort einen Teil der Verbindungen an oder startet nicht.', {
                    ports: busyPorts.join(', '),
                  })}
                </div>
              )}
              <div className="strix-inline-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy !== null || preview.blockers.length > 0}
                  onClick={() => void start()}
                >
                  {busy === 'start' ? <Loader2 size={16} className="spin" /> : <PackageOpen size={16} />}
                  {plural(preview.targets.length, { one: 'Einen Eintrag übernehmen', other: '{count} Einträge übernehmen' })}
                </button>
                <Link className="btn btn-ghost" href="/reverse-proxy/import">{t('Stattdessen einzelne Ziele importieren')}</Link>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function Notes({ title, entries }: { title: string; entries: TakeoverPreview['notes'] }) {
  const { t } = useT();
  if (entries.length === 0) return null;
  return (
    <div className="sys-block">
      <div className="section-header">
        <h2 className="section-title">
          {title}
          <span className="section-count">{entries.length}</span>
        </h2>
      </div>
      <div className="table-wrap">
        <table className="table table-cards">
          <thead>
            <tr>
              <th>{t('Zeile')}</th>
              <th>{t('Grund')}</th>
              <th>{t('Inhalt')}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry, index) => (
              <tr key={index}>
                <td data-label={t('Zeile')}>{entry.line ?? t('Ganze Datei')}</td>
                <td data-label={t('Grund')}>{entry.reason}</td>
                <td data-label={entry.text ? t('Inhalt') : undefined}>{entry.text && <code>{entry.text}</code>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DiffBlock({ preview }: { preview: TakeoverPreview }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { added, removed } = preview.diff;
  if (added + removed === 0) return null;
  return (
    <div className="sys-block">
      <button type="button" className="btn btn-ghost" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <ChevronRight size={16} />
        {t('Unterschied zur Datei des alten Servers (+{added}, -{removed})', { added, removed })}
      </button>
      {open && (
        <div data-fold>
          <ConfigDiff diff={preview.diff} />
        </div>
      )}
    </div>
  );
}
