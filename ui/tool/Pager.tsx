'use client';

import { useT } from '@/lib/i18n/react';

/** Blättern unter einer Liste, deren Gesamtzahl niemand kennt. Ohne Handler ist die Richtung gesperrt. */
export default function Pager({
  page,
  onBack,
  onNext,
}: {
  /** Ab 1. */
  page: number;
  onBack?: () => void;
  onNext?: () => void;
}) {
  const { t } = useT();
  return (
    <div className="pager">
      <span className="pager__page">{t('Seite {page}', { page })}</span>
      <div className="strix-form-actions">
        <button className="btn btn-secondary btn-sm" type="button" onClick={onBack} disabled={!onBack}>
          {t('Zurück')}
        </button>
        <button className="btn btn-secondary btn-sm" type="button" onClick={onNext} disabled={!onNext}>
          {t('Weiter')}
        </button>
      </div>
    </div>
  );
}
