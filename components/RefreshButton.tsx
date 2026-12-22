'use client';

import { Loader2, RefreshCw } from 'lucide-react';
import { useT } from '@/lib/i18n/react';

/**
 * „Aktualisieren“, auf jeder Seite derselbe Knopf: nur das Symbol, der Name im Tooltip. Die
 * Seiten aktualisieren sich selbst, er ist der Ausweg und nicht die Handlung der Seite.
 */
export default function RefreshButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const { t } = useT();
  return (
    <button
      type="button"
      className="btn btn-secondary btn-icon"
      // Ohne Argument: ein Klick übergäbe sonst sein Ereignis, und viele Lader nehmen als erstes `quiet`.
      onClick={() => onClick()}
      disabled={busy}
      data-tooltip={t('Aktualisieren')}
      aria-label={t('Aktualisieren')}
    >
      {busy ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
    </button>
  );
}
