'use client';

import { useCallback, useEffect, useState } from 'react';
import { GitCompareArrows, Undo2, X } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import ErrorNote from '@/components/ErrorNote';
import { errorText } from '@/components/errorText';
import { SkeletonRows } from '@/components/Skeleton';
import { useMountedLoad } from '@/components/useMountedLoad';
import { formatDateTime } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import type { ConfigVersionDiff, ConfigVersionView } from '@/lib/haproxy/config-versions';
import type { DiffKind, DiffLine } from '@/lib/haproxy/line-diff';
import { Overlay } from '@/ui/tool/Overlay';

/**
 * Der Unterschied einer Fassung zu heute, in der Richtung des Zurückholens:
 * grün kommt dazu, rot fällt weg. So steht hier genau das, was der Knopf im
 * Fuß täte.
 */

/** Darüber erst auf Klick: ein Import ändert Tausende Zeilen, und jede ist ein Element. */
const FIRST_LINES = 400;

const SIGNS: Record<DiffKind, string> = { same: ' ', added: '+', removed: '−' };

/** Die ersten `limit` Zeilen, Abschnitte bleiben Abschnitte. */
function firstLines(hunks: DiffLine[][], limit: number): DiffLine[][] {
  const shown: DiffLine[][] = [];
  let left = limit;
  for (const hunk of hunks) {
    if (left <= 0) break;
    shown.push(hunk.slice(0, left));
    left -= hunk.length;
  }
  return shown;
}

export default function VersionDiffDialog({
  version,
  onRestore,
  onClose,
}: {
  version: ConfigVersionView;
  /** `null`: hier lässt sich nichts zurückholen (Folgeknoten). */
  onRestore: (() => void) | null;
  onClose: () => void;
}) {
  const { apiFetch } = useApp();
  const { t, plural, locale } = useT();
  const [data, setData] = useState<ConfigVersionDiff | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/haproxy/versions/${version.id}`);
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.error);
      setData(body.data);
      setError('');
    } catch (err: unknown) {
      setError(errorText(err, t('Der Unterschied konnte nicht geladen werden.')));
    }
  }, [apiFetch, version.id, t]);
  useMountedLoad(load);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Die Rückfrage liegt darüber und hat ihr eigenes Abbrechen.
      if (event.key === 'Escape' && !document.querySelector('.confirm-dialog')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const diff = data?.diff ?? null;
  const total = diff ? diff.hunks.reduce((sum, hunk) => sum + hunk.length, 0) : 0;
  const hunks = diff ? (all ? diff.hunks : firstLines(diff.hunks, FIRST_LINES)) : [];

  return (
    <Overlay onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal cfg-diff-modal" role="dialog" aria-modal="true" aria-label={t('Unterschied zu heute')}>
        <div className="modal-header">
          <h2 className="modal-title">
            {t('Unterschied zu heute')}
            <span className="modal-subject">{formatDateTime(locale, version.savedAt)}</span>
          </h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('Dialog schließen')}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {error ? (
            <div className="alert alert-danger"><ErrorNote text={error} /></div>
          ) : !diff ? (
            <SkeletonRows count={3} />
          ) : diff.hunks.length === 0 ? (
            <div className="empty-state">
              <GitCompareArrows size={40} />
              <h3>{t('Kein Unterschied')}</h3>
              <p>{t('Diese Fassung ist der heutige Stand.')}</p>
            </div>
          ) : (
            <>
              <div className="cfg-diff-legend">
                <span className="cfg-diff-count" data-kind="added">
                  {plural(diff.added, { one: '{count} Zeile kommt dazu', other: '{count} Zeilen kommen dazu' })}
                </span>
                <span className="cfg-diff-count" data-kind="removed">
                  {plural(diff.removed, { one: '{count} Zeile fällt weg', other: '{count} Zeilen fallen weg' })}
                </span>
                <span>{t('Hashes und Schlüssel sind als *** ausgeblendet.')}</span>
              </div>
              <div className="cfg-diff">
                {hunks.map((hunk, index) => (
                  <div className="cfg-diff-hunk" key={index}>
                    {hunk.map((line) => (
                      <div className="cfg-diff-line" data-kind={line.kind} key={`${line.before}-${line.after}`}>
                        <span className="cfg-diff-number" aria-hidden="true">{line.before ?? line.after}</span>
                        <span className="cfg-diff-sign" aria-hidden="true">{SIGNS[line.kind]}</span>
                        {line.kind !== 'same' && (
                          <span className="sr-only">{line.kind === 'added' ? t('Kommt dazu:') : t('Fällt weg:')}</span>
                        )}
                        <span className="cfg-diff-text">{line.text}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              {!all && total > FIRST_LINES && (
                <div className="logs-more">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAll(true)}>
                    {t('Alle {count} Zeilen anzeigen', { count: total })}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t('Schließen')}
          </button>
          {onRestore && diff && diff.hunks.length > 0 && (
            <button type="button" className="btn btn-primary" onClick={onRestore}>
              <Undo2 size={16} />
              {t('Zurückholen')}
            </button>
          )}
        </div>
      </div>
    </Overlay>
  );
}
