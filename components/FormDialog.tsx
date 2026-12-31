'use client';

import type { FormEvent, ReactNode } from 'react';
import { Loader2, X, type LucideIcon } from 'lucide-react';
import { useT } from '@/lib/i18n/react';
import { Overlay } from '@/ui/tool/Overlay';

/** Ein Fenster mit Formular: Titel, Felder, „Abbrechen“ und der eine Knopf. Solange `busy` gilt, bleibt es offen. */
export default function FormDialog({
  title,
  subject,
  icon: Icon,
  submitLabel,
  busy,
  ready = true,
  onSubmit,
  onClose,
  children,
}: {
  title: ReactNode;
  /** Worum es geht, etwa der Name der Datei. */
  subject?: string;
  icon: LucideIcon;
  submitLabel: string;
  busy: boolean;
  /** Ob sich abschicken lässt. */
  ready?: boolean;
  onSubmit: () => void | Promise<void>;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useT();

  function submit(event: FormEvent) {
    event.preventDefault();
    void onSubmit();
  }

  return (
    <Overlay onDismiss={() => !busy && onClose()}>
      <form className="modal" onSubmit={submit}>
        <div className="modal-header">
          <h2 className="modal-title">
            {title}
            {subject && <span className="modal-subject">{subject}</span>}
          </h2>
          <button type="button" className="modal-close" onClick={onClose} disabled={busy} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            {t('Abbrechen')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !ready}>
            {busy ? <Loader2 size={16} className="spin" /> : <Icon size={16} />}
            {submitLabel}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
