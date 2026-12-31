'use client';

import { useCallback, useEffect, useState } from 'react';
import { lastKept, useKeep } from '@/ui/tool/useKept';
import { DoorOpen, KeyRound, Timer, Waypoints } from 'lucide-react';
import { useApp } from '@/components/AppShell';
import ErrorNote from '@/components/ErrorNote';
import PageHeading from '@/components/PageHeading';
import PortalAccessDialog from '@/components/portal/PortalAccessDialog';
import PortalCard from '@/components/portal/PortalCard';
import PortalDialog from '@/components/portal/PortalDialog';
import PortalEntries from '@/components/portal/PortalEntries';
import PortalGrants from '@/components/portal/PortalGrants';
import { subscribeRunFinished } from '@/components/runs/runs';
import { SkeletonRows } from '@/components/Skeleton';
import { useAllowed } from '@/components/useAllowed';
import { useMountedLoad } from '@/components/useMountedLoad';
import { usePolling } from '@/components/usePolling';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import type { PortalOverview } from '@/lib/portal/actions';
import { InfoHint } from '@/ui/primitives/InfoHint';

const STEPS = [
  { icon: KeyRound, text: msgid('Jemand meldet sich auf einer eigenen Seite mit dem Strix-Konto an.') },
  { icon: Timer, text: msgid('Die Internetadresse des Anschlusses ist danach eine Stunde freigeschaltet.') },
  { icon: Waypoints, text: msgid('Von dort aus gehen SSH, Datenbanken und Apps, für alle anderen bleiben sie zu.') },
];

/** Captive Portal: nach einer Anmeldung kommt der Anschluss für eine begrenzte Zeit an gesperrte Ziele. */
export default function CaptivePortalPage() {
  const { apiFetch } = useApp();
  const manage = useAllowed()('POST /api/haproxy/portal');
  const { t } = useT();
  const [portal, setPortal] = useState<PortalOverview | null>(() => lastKept('portal') ?? null);
  useKeep('portal', portal);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [runId, setRunId] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/haproxy/portal');
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error);
      setPortal(data.data);
      setError('');
    } catch {
      setError(t('Das Captive Portal konnte nicht geladen werden.'));
    }
  }, [apiFetch, t]);
  useMountedLoad(load);
  usePolling(load, 15_000);
  useEffect(
    () =>
      subscribeRunFinished((run) => {
        if (run.kind !== 'haproxy') return;
        void load().then(() => setRunId((current) => (current === run.id ? '' : current)));
      }),
    [load]
  );

  const page = portal?.page ?? null;
  return (
    <>
      <div className="page-header">
        <PageHeading
          title={
            <>
              {t('Captive Portal')}
              <InfoHint
                text={t(
                  'Den Begriff kennt man vom WLAN im Hotel: erst anmelden, dann geht es weiter. Hier meldet man sich auf einer öffentlichen Seite an, und danach kommt der eigene Internetanschluss für eine begrenzte Zeit an Ziele, die sonst gesperrt sind.'
                )}
              />
            </>
          }
          note={t('Anmelden, dann ist der eigene Anschluss für eine Zeit freigeschaltet.')}
        />
      </div>

      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}
      {!portal ? (
        !error && <div className="card"><SkeletonRows /></div>
      ) : page ? (
        <div className="strix-fit">
          <div className="strix-main-side">
            <div className="strix-stack">
              <PortalGrants grants={portal.grants} reload={load} />
              <PortalEntries entries={portal.entries} on={!page.paused} onAdd={manage && portal.candidates.length > 0 ? () => setChoosing(true) : null} />
            </div>
            <div className="strix-side">
              <PortalCard portal={portal} page={page} busy={runId !== ''} onStarted={setRunId} onEdit={() => setDialog(true)} />
            </div>
          </div>
        </div>
      ) : (
        <>
          {portal.entries.length > 0 && (
            <div className="alert alert-warning sys-block">
              {t('Ohne Portal kommt hier niemand über Captive-Portal-IPs durch: {names}.', { names: portal.entries.map((entry) => entry.name).join(', ') })}
            </div>
          )}
          <div className="card">
            <div className="empty-state portal-intro">
              <DoorOpen size={40} />
              <h3>{t(runId ? 'Das Portal wird eingerichtet' : 'Unterwegs an Ihre Dienste')}</h3>
              <ol>
                {STEPS.map(({ icon: Icon, text }) => (
                  <li key={text}>
                    <Icon size={18} aria-hidden="true" />
                    {t(text)}
                  </li>
                ))}
              </ol>
              {manage && (
                <button type="button" className="btn btn-primary" onClick={() => setDialog(true)} disabled={runId !== ''}>
                  <DoorOpen size={16} />
                  {t('Einrichten')}
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {choosing && portal && <PortalAccessDialog candidates={portal.candidates} onClose={() => setChoosing(false)} />}
      {dialog && portal && (
        <PortalDialog
          portal={portal}
          onStarted={(id) => {
            setRunId(id);
            void load();
          }}
          onClose={() => setDialog(false)}
        />
      )}
    </>
  );
}
