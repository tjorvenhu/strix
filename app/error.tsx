'use client';

import Link from 'next/link';
import { RefreshCw } from 'lucide-react';
import { AuthCard } from '@/ui/auth/AuthCard';
import { pageErrorText } from '@/components/pageErrorText';
import { useT } from '@/lib/i18n/react';

/**
 * Ein Fehler, den keine Seite selbst abgefangen hat. Ohne diese Datei zeigt
 * Next seine eigene Seite auf Englisch.
 *
 * Innerhalb des Rahmens fängt `app/(app)/error.tsx` ihn vorher.
 */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useT();
  return (
    <AuthCard
      standalone
      title={t('Das hat nicht geklappt')}
      subtitle={t(pageErrorText(error), { digest: error.digest ?? '' })}
    >
      <button className="auth-submit" type="button" onClick={reset}>
        <RefreshCw size={15} />
        {t('Erneut versuchen')}
      </button>
      <p className="auth-footer">
        <Link href="/dashboard">{t('Zur Übersicht')}</Link>
      </p>
    </AuthCard>
  );
}
