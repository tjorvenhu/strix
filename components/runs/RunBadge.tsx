'use client';

import { ChevronRight, Loader2 } from 'lucide-react';
import { useT } from '@/lib/i18n/react';
import type { RunStatus } from '@/lib/types';
import { RUN_STATUS_CLASS, RUN_STATUS_LABELS } from '@/components/system/format';

/** Der Zustand eines Laufs, in jeder Historie gleich. */
export default function RunBadge({ status }: { status: RunStatus }) {
  const { t } = useT();
  return (
    <span className={`badge-status ${RUN_STATUS_CLASS[status] ?? 'badge-neutral'}`}>
      {status === 'running' && <Loader2 size={12} className="spin" />}
      {RUN_STATUS_LABELS[status] ? t(RUN_STATUS_LABELS[status]) : status}
    </span>
  );
}

/** Der Knopf am Ende einer Zeile der Historie, der ihre Schritte aufklappt. */
export function RunToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = useT();
  const label = open ? t('Schritte ausblenden') : t('Schritte anzeigen');
  return (
    <div className="actions strix-actions-end">
      <button
        type="button"
        className="btn btn-ghost btn-icon btn-sm"
        data-tooltip={label}
        data-tooltip-pos="left"
        aria-label={label}
        aria-expanded={open}
        onClick={onToggle}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}
