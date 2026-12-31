'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '@/components/AppShell';
import { useMountedLoad } from '@/components/useMountedLoad';
import { usePolling } from '@/components/usePolling';
import { useT } from '@/lib/i18n/react';
import RunCard from '@/components/runs/RunCard';
import RunOverlay from '@/components/runs/RunOverlay';
import {
  clearReopenRun,
  emitRunFinished,
  peekReopenRun,
  reloadKeepingRun,
  runKey,
  subscribeOpenRun,
  type RunRef,
} from '@/components/runs/runs';
import { handedOver, replacesStrix, type RunView } from '@/components/runs/sources';
import type { ActivityJob } from '@/app/api/activity/route';

const POLL_MS = 4000;
/** Mehr Karten übereinander verdecken die Seite. Der Rest steht als Zahl darüber. */
const MAX_CARDS = 3;

/**
 * Die Karten der laufenden Vorgänge unten rechts und das Fenster dazu
 * (`components/runs/`).
 *
 * Eine Karte bekommt, was diese Seite auslöst (`startRun`), und alles, was der
 * Server gerade tut: ein Lauf aus einem anderen Tab oder einer vor dem Neuladen
 * erscheint hier von selbst. Jede Karte verfolgt ihren Lauf selbst und sagt sein
 * Ende. Ein Fenster geht nur auf Klick auf.
 *
 * Beim Tausch von Strix und beim Zurückspielen antwortet danach ein anderer
 * Prozess: die Seite lädt neu, sobald Strix wieder antwortet, und Karte oder
 * Fenster sind danach wieder da.
 */
export default function ActivityIndicator() {
  const { apiFetch, toLogin } = useApp();
  const { t } = useT();
  const [cards, setCards] = useState<RunRef[]>(() => {
    const reopen = peekReopenRun();
    return reopen?.request.watch ? [reopen.request] : [];
  });
  const [modal, setModal] = useState<RunRef | null>(() => {
    const reopen = peekReopenRun();
    return reopen?.open ? reopen.request : null;
  });

  const modalRef = useRef(modal);
  const jobsRef = useRef<ActivityJob[]>([]);
  /** Läufe, die diese Seite laufen gesehen hat. Nur nach ihrem Ende wird neu geladen, sonst nach jedem Neuladen wieder. */
  const seenRunning = useRef(new Set<string>());
  /** Schon gezeigt und wieder weg: der nächste Takt soll die Karte nicht noch einmal bringen. */
  const gone = useRef(new Set<string>());
  /** Strix hat seit der letzten Antwort nicht geantwortet. */
  const sawDown = useRef(false);

  useEffect(() => {
    modalRef.current = modal;
  }, [modal]);
  useEffect(() => clearReopenRun(), []);

  const add = useCallback((ref: RunRef) => {
    setCards((current) => (current.some((card) => runKey(card) === runKey(ref)) ? current : [...current, ref]));
  }, []);

  useEffect(
    () =>
      subscribeOpenRun(({ watch, ...ref }) => {
        if (watch) add(ref);
        else setModal(ref);
      }),
    [add]
  );

  /** Ob gerade ein Lauf Strix ersetzt. Dann heißt „antwortet wieder": neu laden. */
  const replacing = useCallback(() => jobsRef.current.some((job) => replacesStrix(job.kind, job.component)), []);

  /** Neu laden und danach weitermachen: die Karte ist wieder da, ein offenes Fenster auch. */
  const reload = useCallback((fallback?: RunRef) => {
    const job = jobsRef.current.find((entry) => replacesStrix(entry.kind, entry.component));
    const target: RunRef | null = modalRef.current ?? fallback ?? (job ? { kind: job.kind, id: job.id } : null);
    reloadKeepingRun(target ? { request: { ...target, watch: true }, open: modalRef.current !== null } : null);
  }, []);

  const finished = useCallback(
    (ref: RunRef, view: RunView | null) => {
      if (view && ref.kind === 'update' && view.component === 'strix' && handedOver(view) && seenRunning.current.has(runKey(ref))) {
        // Die Seite stammt noch aus dem alten Abbild.
        reload(ref);
        return;
      }
      emitRunFinished(ref, view?.status ?? null);
    },
    [reload]
  );

  const poll = useCallback(async () => {
    let res: Response;
    let data: { success?: boolean; data?: { jobs: ActivityJob[] } } | null;
    try {
      res = await apiFetch('/api/activity', { cache: 'no-store' });
      data = await res.json();
    } catch {
      // Keine Antwort, oder eine Fehlerseite von HAProxy statt JSON.
      sawDown.current = true;
      return;
    }
    if (res.status === 401) {
      // Die Sitzung ist weg. Nach dem Zurückspielen soll der Lauf das Neuladen überstehen.
      if (sawDown.current || replacing()) reload();
      else toLogin();
      return;
    }
    if (!data?.success || !data.data) {
      sawDown.current = true;
      return;
    }
    if (sawDown.current && replacing()) {
      reload();
      return;
    }
    sawDown.current = false;

    jobsRef.current = data.data.jobs;
    for (const job of data.data.jobs) {
      seenRunning.current.add(runKey(job));
      if (!gone.current.has(runKey(job))) add({ kind: job.kind, id: job.id });
    }
  }, [apiFetch, add, reload, replacing, toLogin]);
  useMountedLoad(poll);
  // Im verdeckten Tab ruht das. Einen Lauf, den diese Seite schon zeigt, verfolgt seine Karte weiter.
  usePolling(poll, POLL_MS);

  const extra = cards.length - MAX_CARDS;
  return (
    <>
      <div className="run-dock" role="region" aria-label={t('Laufende Vorgänge')}>
        {extra > 0 && <span className="run-dock__more">{t('{count} weitere', { count: extra })}</span>}
        {cards.map((card, index) => (
          <RunCard
            key={runKey(card)}
            run={card}
            hidden={index >= MAX_CARDS || (modal !== null && runKey(modal) === runKey(card))}
            onOpen={() => setModal({ ...card, fresh: false })}
            onFinished={(view) => finished(card, view)}
            onLeave={() => {
              gone.current.add(runKey(card));
              setCards((current) => current.filter((entry) => runKey(entry) !== runKey(card)));
            }}
          />
        ))}
      </div>
      {modal && <RunOverlay key={runKey(modal)} run={modal} onClose={() => setModal(null)} />}
    </>
  );
}
