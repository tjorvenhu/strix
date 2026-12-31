'use client';

import { Info } from 'lucide-react';
import { readRewriteInput, rewritePath, validateRewrite, type PathRewrite } from '@/lib/haproxy/path-rewrite';
import { useT } from '@/lib/i18n/react';
import Segmented from '@/ui/tool/Segmented';

/** Eine Umschreibung im Formular. Die Angaben bleiben stehen, wenn jemand die Art wechselt. */
export interface RewriteDraft {
  mode: 'keep' | 'remove' | 'replace';
  from: string;
  to: string;
}

export function rewriteDraft(rewrite: PathRewrite | null | undefined): RewriteDraft {
  if (!rewrite) return { mode: 'keep', from: '', to: '' };
  return rewrite.to === '/' ? { mode: 'remove', from: rewrite.from, to: '' } : { mode: 'replace', ...rewrite };
}

/** Was geschickt wird. Eine angefangene geht mit und fällt in der Prüfung auf, statt still zu fehlen. */
export function rewriteOf({ mode, from, to }: RewriteDraft): PathRewrite | null {
  if (mode === 'keep') return null;
  return readRewriteInput({ from, to: mode === 'remove' ? '/' : to });
}

/** Den Anfang des Pfads auf dem Weg zum Ziel wegnehmen oder ersetzen, mit dem Beispiel aus den echten Angaben. */
export default function RewriteFields({
  value,
  onChange,
  host,
  target,
  suggestion,
}: {
  value: RewriteDraft;
  onChange: (next: RewriteDraft) => void;
  /** Für das Beispiel: Domain und Ziel, wie sie im Formular stehen. */
  host: string;
  target: string;
  /** Der Anfang, um den es meist geht: der Pfad der Regel. */
  suggestion: string;
}) {
  const { t, rich } = useT();
  const rewrite = rewriteOf(value);
  const usable = rewrite !== null && validateRewrite(rewrite) === null;
  const called = rewrite ? `${rewrite.from === '/' ? '' : rewrite.from}/preise` : '';
  return (
    <>
      <div>
        <Segmented
          label={t('Pfad umschreiben')}
          value={value.mode}
          options={[
            { value: 'keep', label: t('Unverändert') },
            { value: 'remove', label: t('Anfang entfernen') },
            { value: 'replace', label: t('Anfang ersetzen') },
          ]}
          onChange={(mode) => onChange({ ...value, mode, from: value.from || suggestion })}
        />
      </div>
      {value.mode !== 'keep' && (
        <div className="form-row">
          <label className="form-group">
            <span className="form-label">{t('Anfang des Pfads')}</span>
            <input
              className="form-input"
              value={value.from}
              onChange={(event) => onChange({ ...value, from: event.target.value })}
              placeholder="/app"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          {value.mode === 'replace' && (
            <label className="form-group">
              <span className="form-label">{t('Wird zu')}</span>
              <input
                className="form-input"
                value={value.to}
                onChange={(event) => onChange({ ...value, to: event.target.value })}
                placeholder="/shop"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          )}
        </div>
      )}
      {usable && (
        <div className="form-note">
          <Info size={14} />
          <span>
            {rich('{called} kommt beim Ziel als {sent} an.', {
              called: <code>{`${host || 'app.example.org'}${called}`}</code>,
              sent: <code>{`${target || '10.0.0.20:8080'}${rewritePath(rewrite, called)}`}</code>,
            })}
          </span>
        </div>
      )}
    </>
  );
}
