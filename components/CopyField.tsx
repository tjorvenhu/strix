'use client';

import { Copy } from 'lucide-react';
import { useCopy } from '@/ui/tool/useCopy';
import { useT } from '@/lib/i18n/react';

/** Ein Wert, den man woanders einträgt: lesbar, markierbar und mit einem Knopf zum Kopieren. */
export default function CopyField({ value, label }: { value: string; label: string }) {
  const copy = useCopy();
  const { t } = useT();
  return (
    <div className="form-list-row">
      <input className="form-input mono" readOnly value={value} aria-label={label} onFocus={(event) => event.target.select()} />
      <button type="button" className="btn btn-secondary btn-icon" data-tooltip={t('Kopieren')} aria-label={t('Kopieren')} onClick={() => copy(value)}>
        <Copy size={16} />
      </button>
    </div>
  );
}
