'use client';

import { Loader2, Save, X } from 'lucide-react';
import type { LineDiff } from '@/lib/haproxy/line-diff';
import { useT } from '@/lib/i18n/react';
import { Overlay } from '@/ui/tool/Overlay';
import ConfigDiff from './ConfigDiff';
import '@/app/logs.css';

/** Vor dem Speichern eigener Zeilen: was sich an der Konfiguration ändert. HAProxy hat sie schon geprüft. */
export default function CustomPreviewDialog({ diff, warnings, saving, onApply, onClose }: { diff: LineDiff; warnings: string[]; saving: boolean; onApply: () => void; onClose: () => void }) {
  const { t } = useT();
  return (
    <Overlay onDismiss={() => !saving && onClose()}>
      <div className="modal cfg-diff-modal">
        <div className="modal-header">
          <h2 className="modal-title">{t('Das ändert sich an der Konfiguration')}</h2>
          <button type="button" className="modal-close" onClick={onClose} disabled={saving} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          {warnings.map((warning) => (
            <div className="alert alert-warning" key={warning}>{warning}</div>
          ))}
          <ConfigDiff diff={diff} />
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>{t('Zurück')}</button>
          <button type="button" className="btn btn-primary" onClick={onApply} disabled={saving}>
            {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
            {t('Übernehmen')}
          </button>
        </div>
      </div>
    </Overlay>
  );
}
