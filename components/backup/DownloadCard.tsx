'use client';

import { useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Archive, Download, FileCode, Loader2, X } from 'lucide-react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { saveResponse } from '@/components/saveResponse';
import { useT } from '@/lib/i18n/react';

/** Fragt nach dem Passwort und lädt dann eine Sicherung: eine frische, oder `name` aus dem Ordner. */
export function DownloadBackupDialog({ name, onClose }: { name: string | null; onClose: () => void }) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch('/api/backup/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, ...(name ? { name } : {}) }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error);
      await saveResponse(res, name ?? 'strix-backup.tar.gz');
      notify({ variant: 'success', message: t('Die Sicherung ist heruntergeladen.') });
      onClose();
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Herunterladen fehlgeschlagen'), message: errorText(err, t('Die Sicherung ließ sich nicht herunterladen.')) });
      setBusy(false);
    }
  }

  // Am Ende der Seite und nicht in der Karte: deren Abstand träfe sonst auch die Abdunklung.
  return createPortal(
    <div className="modal-overlay" onClick={(event) => event.target === event.currentTarget && !busy && onClose()}>
      <div className="modal">
        <div className="modal-header">
          <h2 className="modal-title">{t('Sicherung herunterladen')}</h2>
          <button type="button" className="modal-close" onClick={onClose} disabled={busy} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </div>
        <form onSubmit={submit}>
          <div className="modal-body">
            <p className="form-hint">{t('Die Datei enthält private Schlüssel. Bitte sicher aufbewahren.')}</p>
            <div className="form-group">
              <label className="form-label" htmlFor="download-password">{t('Passwort Ihres Kontos')}</label>
              <input
                id="download-password"
                className="form-input"
                type="password"
                required
                autoFocus
                autoComplete="current-password"
                value={password}
                disabled={busy}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
              {t('Abbrechen')}
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || !password}>
              {busy ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
              {busy ? t('Wird erstellt…') : t('Herunterladen')}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}

/** Die Karte „Herunterladen“: alles, oder nur `haproxy.cfg`. */
export default function DownloadCard({ available }: { available: boolean }) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState(false);

  async function downloadConfig() {
    setConfig(true);
    try {
      const res = await apiFetch('/api/haproxy/config-file', { method: 'POST' });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error);
      await saveResponse(res, 'haproxy.cfg');
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Herunterladen fehlgeschlagen'), message: errorText(err, t('Die Konfiguration ließ sich nicht herunterladen.')) });
    } finally {
      setConfig(false);
    }
  }

  return (
    <div className="card sys-block">
      <div className="card-header">
        <h2 className="card-title">
          <Download size={17} strokeWidth={1.5} />
          {t('Herunterladen')}
        </h2>
      </div>
      <div className="card-body strix-download-list">
        <div className="strix-download">
          <Archive size={20} strokeWidth={1.5} />
          <div>
            <strong>
              {t('Komplette Sicherung')}
              <InfoHint
                text={t('Datenbank, Schlüssel, HAProxy mit Zertifikaten und Fehlerseiten, acme.sh. Nicht dabei: Zugriffsprotokoll und Abbilder.')}
              />
            </strong>
            <span>{t('Damit steht Strix auf einem neuen Server wieder genauso da.')}</span>
          </div>
          <button type="button" className="btn btn-primary" disabled={!available} onClick={() => setOpen(true)}>
            <Download size={16} />
            {t('Herunterladen')}
          </button>
        </div>
        <div className="strix-download">
          <FileCode size={20} strokeWidth={1.5} />
          <div>
            <strong>{t('Nur die HAProxy-Konfiguration')}</strong>
            <span>{t('Alles, was HAProxy braucht, um ohne Strix zu laufen: Konfiguration, Zertifikate, Fehlerseiten und Listen.')}</span>
          </div>
          <button type="button" className="btn btn-secondary" disabled={config} onClick={() => void downloadConfig()}>
            {config ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
            {t('Herunterladen')}
          </button>
        </div>
      </div>
      {open && <DownloadBackupDialog name={null} onClose={() => setOpen(false)} />}
    </div>
  );
}
