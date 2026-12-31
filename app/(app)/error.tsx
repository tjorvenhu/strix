'use client';

import { useEffect } from 'react';
import { AlertTriangle, ChevronRight, RefreshCw } from 'lucide-react';
import { pageErrorText } from '@/components/pageErrorText';
import { useT } from '@/lib/i18n/react';

/**
 * Eine Seite ist gescheitert, der Rahmen steht noch: Leiste, Suche und laufende Vorgänge bleiben.
 * Was der Rahmen selbst nicht übersteht, fängt `app/error.tsx`.
 */
export default function AppErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useT();
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="card">
      <div className="empty-state">
        <AlertTriangle size={40} />
        <h1>{t('Diese Seite ist abgestürzt')}</h1>
        <p>{t(pageErrorText(error), { digest: error.digest ?? '' })}</p>
        <button className="btn btn-primary" type="button" onClick={reset}>
          <RefreshCw size={16} />
          {t('Erneut versuchen')}
        </button>
      </div>
      {!error.digest && error.message && (
        <details className="run-details">
          <summary>
            <ChevronRight size={14} />
            {t('Technische Details')}
          </summary>
          <div className="run-details__body">
            <pre className="run-log">{error.message}</pre>
          </div>
        </details>
      )}
    </div>
  );
}
