'use client';

import { Loader2, Plus } from 'lucide-react';
import { useT } from '@/lib/i18n/react';

/**
 * „Ziel anlegen“. Jedes Ziel gehört in eine Gruppe, aber danach fragt der Knopf nicht: gibt es
 * mehrere, steht die erste im Kopf des Fensters und lässt sich dort wechseln (`GroupPick`). Fehlt
 * jede, entsteht sie im selben Klick (`useTargetActions`), so lange dreht der Knopf.
 */
export default function NewTargetButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const { t } = useT();
  return (
    <button type="button" className="btn btn-primary" disabled={busy} onClick={onClick}>
      {busy ? <Loader2 size={16} className="spin" /> : <Plus size={16} />}
      {t('Ziel anlegen')}
    </button>
  );
}
