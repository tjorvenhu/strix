'use client';

import { Loader2, Save } from 'lucide-react';
import { useT } from '@/lib/i18n/react';

/** Der Knopf am Ende eines Formulars auf einer Seite. */
export default function SaveButton({ saving, disabled }: { saving: boolean; disabled?: boolean }) {
  const { t } = useT();
  return (
    <button className="btn btn-primary" type="submit" disabled={saving || disabled}>
      {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
      {t('Speichern')}
    </button>
  );
}
