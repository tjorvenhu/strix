'use client';

import { Suspense, useCallback, useState } from 'react';
import PageHeading from '@/components/PageHeading';
import { useRouter, useSearchParams } from 'next/navigation';
import { History } from 'lucide-react';
import { SkeletonRows } from '@/components/Skeleton';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import RunsView from './RunsView';
import HaproxyLogView from './HaproxyLogView';
import BrandLogo from '@/components/BrandLogo';
import { useTabMotion } from '@/components/AreaTabs';
import '../../../logs.css';

/**
 * Reverse-Proxy → Logs: je Quelle ein Reiter.
 *
 * „Vorgänge" ist, was Strix an der Konfiguration geändert hat
 * (`haproxy_runs`). Wie `haproxy.cfg` danach aussah, steht unter „HAProxy“, Reiter
 * „Fassungen“. „HAProxy-Log" ist, was HAProxy selbst schreibt: jede
 * Anfrage und jede Meldung des Prozesses, aus der Datei des Mitschnitts
 * (`lib/haproxy-log.ts`). Getrennt, weil das eine eine Historie mit Schritten
 * ist und das andere ein Strom von tausenden Zeilen am Tag.
 *
 * Der Reiter steht in der Adresse (`?ansicht=haproxy`), damit sich ein Link
 * direkt auf das Log setzen lässt.
 */

type View = 'runs' | 'haproxy';

/** Der Reiter in der Adresse (`?ansicht=`). „Vorgänge" steht ohne Angabe da. */
const IN_ADDRESS: Record<Exclude<View, 'runs'>, string> = { haproxy: 'haproxy' };

export default function ReverseProxyLogsPage() {
  // `useSearchParams` verlangt eine Suspense-Grenze, sonst scheitert der Build.
  return (
    <Suspense fallback={<SkeletonRows />}>
      <LogsPage />
    </Suspense>
  );
}

function LogsPage() {
  const { t } = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  const wanted = searchParams.get('ansicht');
  const fromAddress: View =
    (Object.keys(IN_ADDRESS) as Exclude<View, 'runs'>[]).find((key) => IN_ADDRESS[key] === wanted) ?? 'runs';
  const [view, setView] = useState<View>(fromAddress);
  // Ein Link auf dieselbe Seite baut sie nicht neu auf: der Zustand folgt der Adresse, wie in `useArea`.
  const [seen, setSeen] = useState(wanted);
  if (wanted !== seen) {
    setSeen(wanted);
    setView(fromAddress);
  }
  const motion = useTabMotion(view);

  const select = useCallback(
    (next: View) => {
      setView(next);
      router.replace(next === 'runs' ? '/reverse-proxy/logs' : `?ansicht=${IN_ADDRESS[next]}`, { scroll: false });
    },
    [router]
  );

  // Was über den einen Satz unter dem Titel hinausgeht. Das HAProxy-Log braucht nichts weiter.
  const hint =
    view === 'runs'
      ? t('Domains und Ziele stehen mit in der Zeile, damit auch ein entferntes Ziel noch lesbar ist.')
      : null;

  return (
    <>
      <div className="page-header">
        <div>
          <PageHeading
            title={
              <>
                {t('Logs')} {hint && <InfoHint text={hint} />}
              </>
            }
          />
          <p className="page-subtitle">
            {view === 'runs'
              ? t('Was Strix an HAProxy geändert hat, jeder Vorgang mit seinen Schritten.')
              : t('Was HAProxy selbst schreibt: Anfragen und Meldungen, die neueste oben.')}
          </p>
        </div>
      </div>

      <div className={`tabs ${motion}`} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'runs'}
          className={`tab ${view === 'runs' ? 'active' : ''}`}
          onClick={() => select('runs')}
        >
          <History size={15} />
          {t('Vorgänge')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'haproxy'}
          className={`tab ${view === 'haproxy' ? 'active' : ''}`}
          onClick={() => select('haproxy')}
        >
          <BrandLogo brand="haproxy" size={15} />
          {t('HAProxy-Log')}
        </button>
      </div>

      {view === 'runs' ? <RunsView /> : <HaproxyLogView />}
    </>
  );
}
