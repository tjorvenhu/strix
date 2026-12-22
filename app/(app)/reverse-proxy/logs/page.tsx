'use client';

import { Suspense, useCallback, useState } from 'react';
import PageHeading from '@/components/PageHeading';
import { useRouter, useSearchParams } from 'next/navigation';
import { FileClock, History } from 'lucide-react';
import { SkeletonRows } from '@/components/Skeleton';
import { useT } from '@/lib/i18n/react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import RunsView from './RunsView';
import VersionsView from './VersionsView';
import HaproxyLogView from './HaproxyLogView';
import CrowdsecLogView from '@/components/crowdsec/CrowdsecLogView';
import BrandLogo from '@/components/BrandLogo';
import { useApp } from '@/components/AppShell';
import { useTabMotion } from '@/components/AreaTabs';
import '../../../logs.css';

/**
 * Reverse-Proxy → Logs: je Quelle ein Reiter (CrowdSec nur, wenn es eingeschaltet ist).
 *
 * „Vorgänge" ist, was Tyto an der Konfiguration geändert hat
 * (`haproxy_runs`), „Fassungen", wie `haproxy.cfg` danach aussah
 * (`haproxy_versions`). „HAProxy-Log" ist, was HAProxy selbst schreibt: jede
 * Anfrage und jede Meldung des Prozesses, aus der Datei des Mitschnitts
 * (`lib/haproxy-log.ts`). Getrennt, weil das eine eine Historie mit Schritten
 * ist und das andere ein Strom von tausenden Zeilen am Tag.
 *
 * Der Reiter steht in der Adresse (`?ansicht=haproxy`), damit sich ein Link
 * direkt auf das Log setzen lässt.
 */

type View = 'runs' | 'versions' | 'haproxy' | 'crowdsec';

/** Der Reiter in der Adresse (`?ansicht=`). „Vorgänge" steht ohne Angabe da. */
const IN_ADDRESS: Record<Exclude<View, 'runs'>, string> = { versions: 'fassungen', haproxy: 'haproxy', crowdsec: 'crowdsec' };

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
  const crowdsec = useApp().session.features?.crowdsec === true;
  const [chosen, setView] = useState<View>(() => {
    const wanted = searchParams.get('ansicht');
    const found = (Object.keys(IN_ADDRESS) as Exclude<View, 'runs'>[]).find((key) => IN_ADDRESS[key] === wanted);
    return found ?? 'runs';
  });
  // Ohne CrowdSec gibt es dessen Reiter nicht: ein Link mit `?ansicht=crowdsec` landet beim ersten.
  const view: View = chosen === 'crowdsec' && !crowdsec ? 'runs' : chosen;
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
      : view === 'versions'
        ? t('Nach jeder Änderung speichert Tyto den Stand, die letzten 50 bleiben. Zertifikate, Fehlerseiten und DNS-Einträge gehören nicht dazu und kommen beim Zurückholen nicht mit.')
        : view === 'crowdsec'
        ? t('Erkannte Angriffe stehen unter CrowdSec, Ereignisse.')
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
            back={{ label: t('Ziele'), href: '/reverse-proxy' }}
          />
          <p className="page-subtitle">
            {view === 'runs'
              ? t('Was Tyto an HAProxy geändert hat, jeder Vorgang mit seinen Schritten.')
              : view === 'versions'
                ? t('Frühere Stände von haproxy.cfg, die neueste Fassung oben.')
                : view === 'haproxy'
                ? t('Was HAProxy selbst schreibt: Anfragen und Meldungen, die neueste oben.')
                : t('Was CrowdSec und sein Bouncer melden, die neueste Zeile oben.')}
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
          aria-selected={view === 'versions'}
          className={`tab ${view === 'versions' ? 'active' : ''}`}
          onClick={() => select('versions')}
        >
          <FileClock size={15} />
          {t('Fassungen')}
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
        {crowdsec && (
        <button
          type="button"
          role="tab"
          aria-selected={view === 'crowdsec'}
          className={`tab ${view === 'crowdsec' ? 'active' : ''}`}
          onClick={() => select('crowdsec')}
        >
          <BrandLogo brand="crowdsec" size={15} />
          CrowdSec
        </button>
        )}
      </div>

      {view === 'runs' ? <RunsView /> : view === 'versions' ? <VersionsView /> : view === 'haproxy' ? <HaproxyLogView /> : <CrowdsecLogView />}
    </>
  );
}
