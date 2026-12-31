'use client';

import { useState } from 'react';
import { Archive, Download, Package } from 'lucide-react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useApp } from '@/components/AppShell';
import FormDialog from '@/components/FormDialog';
import OwnPasswordField, { useOwnPasswordGiven } from '@/components/OwnPasswordField';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { saveResponse } from '@/components/saveResponse';
import { useT } from '@/lib/i18n/react';

/** Was der Dialog lädt: die Sicherung von Strix, oder HAProxy zum Weiterlaufen ohne Strix. */
type DownloadKind = 'backup' | 'standalone';

/** Fragt nach dem Passwort und lädt dann: eine frische Sicherung, `name` aus dem Ordner, oder HAProxy. */
export function DownloadBackupDialog({
  name,
  kind = 'backup',
  onClose,
}: {
  name: string | null;
  kind?: DownloadKind;
  onClose: () => void;
}) {
  const standalone = kind === 'standalone';
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const [password, setPassword] = useState('');
  const given = useOwnPasswordGiven(password);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      const res = await apiFetch(standalone ? '/api/haproxy/standalone' : '/api/backup/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, ...(name ? { name } : {}) }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error);
      await saveResponse(res, name ?? (standalone ? 'haproxy-standalone.tar.gz' : 'strix-backup.tar.gz'));
      notify({ variant: 'success', message: t(standalone ? 'HAProxy ist heruntergeladen.' : 'Die Sicherung ist heruntergeladen.') });
      onClose();
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Herunterladen fehlgeschlagen'), message: errorText(err, t('Die Datei ließ sich nicht herunterladen.')) });
      setBusy(false);
    }
  }

  return (
    <FormDialog
      title={t(standalone ? 'HAProxy herunterladen' : 'Sicherung herunterladen')}
      icon={Download}
      submitLabel={busy ? t('Wird erstellt…') : t('Herunterladen')}
      busy={busy}
      ready={given}
      onSubmit={submit}
      onClose={onClose}
    >
      <p className="form-hint">{t('Die Datei enthält private Schlüssel. Bitte sicher aufbewahren.')}</p>
      <OwnPasswordField id="download-password" value={password} onChange={setPassword} disabled={busy} autoFocus />
    </FormDialog>
  );
}

/** Die Karte „Herunterladen“: alles, oder HAProxy ohne Strix. */
export default function DownloadCard({ available }: { available: boolean }) {
  const { t } = useT();
  const [open, setOpen] = useState<DownloadKind | null>(null);

  return (
    <div className="card sys-block">
      <div className="card-header">
        <h2 className="card-title">
          <Download size={17} />
          {t('Herunterladen')}
        </h2>
      </div>
      <div className="card-body strix-download-list">
        <div className="strix-download">
          <Archive size={20} />
          <div>
            <strong>
              {t('Komplette Sicherung')}
              <InfoHint
                text={t('Datenbank, Schlüssel, HAProxy mit Zertifikaten und Fehlerseiten. Nicht dabei: Zugriffsprotokoll und Abbilder.')}
              />
            </strong>
            <span>{t('Damit steht Strix auf einem neuen Server wieder genauso da.')}</span>
          </div>
          <button type="button" className="btn btn-primary" disabled={!available} onClick={() => setOpen('backup')}>
            <Download size={16} />
            {t('Herunterladen')}
          </button>
        </div>
        <div className="strix-download">
          <Package size={20} />
          <div>
            <strong>
              {t('HAProxy ohne Strix')}
              <InfoHint
                text={t(
                  'Konfiguration, Zertifikate, Fehlerseiten und Listen, dazu ein Compose-File und eine Anleitung. Zertifikate erneuern sich ohne Strix nicht mehr von selbst.'
                )}
              />
            </strong>
            <span>{t('Entpacken, starten, läuft. Auch ohne Strix.')}</span>
          </div>
          <button type="button" className="btn btn-secondary" disabled={!available} onClick={() => setOpen('standalone')}>
            <Download size={16} />
            {t('Herunterladen')}
          </button>
        </div>
      </div>
      {open && <DownloadBackupDialog name={null} kind={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
