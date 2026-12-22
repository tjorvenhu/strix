'use client';

import { FlaskConical } from 'lucide-react';
import { useT } from '@/lib/i18n/react';

/**
 * Steht an allem, was fälschlich jemanden aussperren kann. Was das heißt, sagt der
 * Tooltip. Ganz ausschalten: „Allgemein, Experimentelle Funktionen“.
 */
export default function ExperimentalBadge() {
  const { t } = useT();
  return (
    <span className="badge-status badge-warning" data-tooltip={t('Noch nicht ausgereift. Kann auch gewollte Besucher aussperren.')}>
      <FlaskConical size={12} />
      {t('Experimentell')}
    </span>
  );
}
