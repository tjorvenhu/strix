'use client';

import { createContext, useContext, useState, useCallback, useRef, type ReactNode } from 'react';
import { AlertTriangle, Copy, Loader2 } from 'lucide-react';
import { useT } from '@/lib/i18n/react';
import { useToast } from './Toast';
import { useCopy } from './useCopy';
import { errorText } from './errorText';
import { Overlay } from './Overlay';

interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'default';
  /** Optional opt-in checkbox (e.g. "delete the data too"). Its state is passed
   *  to onConfirm; callers that don't set a label just ignore the argument. */
  checkboxLabel?: string;
  /** Die zweite, leisere Zeile unter der Beschriftung — wofür der Schalter
   *  konkret gilt (die betroffenen Domains, ein Pfad). */
  checkboxHint?: string;
  /**
   * Ob der Schalter offen steht, wenn der Dialog aufgeht. Vorgabe: aus.
   *
   * An gehört er dorthin, wo das Häkchen den Normalfall beschreibt und nicht
   * die Ausnahme — beim Reverse-Proxy-Ziel etwa der DNS-Eintrag, der ohne den
   * Dienst keinen Zweck mehr hat. Ein Schalter, den man bei neunundzwanzig von
   * dreißig Löschvorgängen erst setzen müsste, wird beim dreißigsten vergessen.
   */
  checkboxDefault?: boolean;
  /** Bestätigen geht erst, wenn der Schalter an ist: für eine Warnung, die gelesen werden soll. */
  checkboxRequired?: boolean;
  /**
   * Verlangt, dass genau dieser Text abgetippt wird, bevor bestätigt werden kann.
   *
   * Für die Handvoll Vorgänge, bei denen ein Klick zu wenig ist, weil sie sich
   * nicht zurücknehmen lassen. Ein Häkchen klickt man weg, einen Namen tippt
   * man nicht versehentlich ab. Bewusst kein zweites Muster daneben: sonst
   * baut die nächste Seite ihr eigenes Löschmodal, und jedes sieht anders aus.
   */
  requireText?: string;
  /** Was über dem Eingabefeld steht. Ohne Angabe eine neutrale Aufforderung. */
  requireTextLabel?: string;
  /**
   * Was noch geklärt wird, während der Dialog schon offen ist. So lange steht `text` mit einem
   * Spinner da, und bestätigen geht noch nicht. `result` ergänzt danach die übrigen Angaben und darf
   * nicht scheitern.
   */
  pending?: { text: string; result: Promise<Partial<ConfirmOptions>> };
  /**
   * Läuft bei offenem Dialog, der Knopf dreht so lange. Wirft es, bleibt der
   * Dialog offen und der Text des Fehlers erscheint als Meldung: der Aufrufer
   * wirft die Meldung der Route und meldet nicht selbst.
   */
  onConfirm?: (checkboxChecked: boolean) => Promise<void>;
  /** Der Titel dieser Meldung, etwa „Entfernen fehlgeschlagen". Ohne Angabe „Fehlgeschlagen". */
  failedTitle?: string;
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function useConfirm() {
  const fn = useContext(ConfirmContext);
  if (!fn) throw new Error('useConfirm must be used within ConfirmProvider');
  return fn;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t } = useT();
  const { notify } = useToast();
  const [dialog, setDialog] = useState<ConfirmOptions | null>(null);
  const [loading, setLoading] = useState(false);
  const [checked, setChecked] = useState(false);
  const [typed, setTyped] = useState('');
  /** Zurückgesetzt beim Öffnen: der Haken am Kopierknopf gehört zu diesem Dialog. */
  const copy = useCopy();
  const resolveRef = useRef<((v: boolean) => void) | null>(null);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      // Eine Rückfrage, die eine neue verdrängt, ist nicht bestätigt.
      resolveRef.current?.(false);
      resolveRef.current = resolve;
      setDialog(options);
      void options.pending?.result.then((more) =>
        setDialog((current) => (current === options ? { ...options, ...more, pending: undefined } : current))
      );
      setLoading(false);
      setChecked(options.checkboxDefault ?? false);
      setTyped('');
    });
  }, []);

  // Exakter Vergleich, kein trim und kein toLowerCase: wer den Namen abtippt,
  // soll den Namen abtippen. Eine Nachsicht hier ist eine Nachsicht beim
  // einzigen Vorgang, der sich nicht rückgängig machen lässt.
  const satisfied = !dialog?.pending && (!dialog?.requireText || typed === dialog.requireText) && (!dialog?.checkboxRequired || checked);

  function handleClose(result: boolean) {
    if (loading) return;
    resolveRef.current?.(result);
    resolveRef.current = null;
    setDialog(null);
  }

  async function handleConfirm() {
    if (dialog?.onConfirm) {
      setLoading(true);
      try {
        await dialog.onConfirm(checked);
      } catch (err) {
        notify({
          variant: 'error',
          title: dialog.failedTitle ?? t('Fehlgeschlagen'),
          message: errorText(err, t('Der Vorgang ist fehlgeschlagen.')),
        });
        setLoading(false);
        return;
      }
      setLoading(false);
      resolveRef.current?.(true);
      resolveRef.current = null;
      setDialog(null);
    } else {
      handleClose(true);
    }
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {dialog && (
        <Overlay onDismiss={() => handleClose(false)}>
          <div className="confirm-dialog">
            <div className="confirm-dialog-icon" data-variant={dialog.variant || 'default'}>
              <AlertTriangle size={24} />
            </div>
            {dialog.title && <h3 className="confirm-dialog-title">{dialog.title}</h3>}
            <p className="confirm-dialog-message">{dialog.message}</p>
            {dialog.pending && (
              <p className="form-hint confirm-dialog-pending" role="status">
                <Loader2 size={14} className="spin" />
                {dialog.pending.text}
              </p>
            )}
            {/* Derselbe Rahmen wie ein Schalter in einem Formular
                (`.form-subsection` mit `-head`): Beschriftung links, Schalter
                rechts, in einem Kasten. Frei zwischen zwei zentrierten Absätzen
                sähe der Schalter aus wie hingefallen, und bei jeder Textlänge
                säße er woanders. */}
            {dialog.checkboxLabel && (
              <label
                className="form-subsection"
                style={{
                  alignSelf: 'stretch',
                  textAlign: 'left',
                  margin: '4px 0 16px',
                  cursor: loading ? 'default' : 'pointer',
                }}
              >
                <div className="form-subsection-head">
                  <div>
                    <div className="form-section-title">{dialog.checkboxLabel}</div>
                    {dialog.checkboxHint && (
                      <div className="form-section-sub">{dialog.checkboxHint}</div>
                    )}
                  </div>
                  <span className="toggle-switch">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={loading}
                      onChange={(e) => setChecked(e.target.checked)}
                    />
                    <span className="toggle-slider" />
                  </span>
                </div>
              </label>
            )}
            {/* `alignSelf: stretch`, weil der Dialog eine zentrierte Spalte ist:
                ohne das nimmt der Block die Breite seines Inhalts an. */}
            {dialog.requireText && (
              <div className="form-group confirm-require">
                {/* Der Knopf steht NEBEN dem Label und nicht darin: ein Knopf
                    innerhalb eines `label` löst beim Klick zusätzlich dessen
                    Fokuswechsel ins Eingabefeld aus. */}
                <label className="form-label is-small">
                  {dialog.requireTextLabel || t('Zum Bestätigen abtippen:')}
                </label>
                <div className="confirm-require-row">
                  <code className="confirm-require-text">{dialog.requireText}</code>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    data-tooltip={t('Kopieren')}
                    disabled={loading}
                    onClick={() => void copy(dialog.requireText ?? '')}
                    aria-label={t('Kennung kopieren')}
                  >
                    <Copy size={16} />
                  </button>
                </div>
                <input
                  className="form-input"
                  value={typed}
                  disabled={loading}
                  onChange={(e) => setTyped(e.target.value)}
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
            )}
            <div className="confirm-dialog-actions">
              <button className="btn btn-secondary" onClick={() => handleClose(false)} disabled={loading}>
                {dialog.cancelLabel || t('Abbrechen')}
              </button>
              <button
                className={`btn ${dialog.variant === 'danger' ? 'btn-danger' : 'btn-primary'}`}
                onClick={handleConfirm}
                // Der Fokus gehört ins Eingabefeld, wenn es eines gibt.
                autoFocus={!dialog.requireText}
                disabled={loading || !satisfied}
              >
                {loading && <Loader2 size={16} className="spin" />}
                {dialog.confirmLabel || t('Bestätigen')}
              </button>
            </div>
          </div>
        </Overlay>
      )}
    </ConfirmContext.Provider>
  );
}
