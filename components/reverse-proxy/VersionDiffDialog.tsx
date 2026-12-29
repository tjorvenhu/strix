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
import { Overlay } from '@/ui/tool/Overlay';
import ConfigDiff from './ConfigDiff';

/**
 * Der Unterschied einer Fassung zu heute, in der Richtung des Zurückholens:
 * grün kommt dazu, rot fällt weg. So steht hier genau das, was der Knopf im
 * Fuß täte.
 */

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
  const { t, locale } = useT();
  const [data, setData] = useState<ConfigVersionDiff | null>(null);
  const [error, setError] = useState('');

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
            <ConfigDiff diff={diff} />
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
