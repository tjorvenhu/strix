'use client';

import { useEffect, useRef, useState } from 'react';
import { useApp } from '@/components/AppShell';
import { loadRun, type LoadResult, type RunView } from './sources';
import { runProgress, type RunProgress } from './progress';
import { emitRunUpdate, type RunRef } from './runs';

/** Ein Vorgang am Proxy dauert oft nur eine Sekunde: seltener gefragt, sähe man nichts davon. */
const FAST_MS = 450;
const SLOW_MS = 1500;
/** So lange steht jeder Schritt mindestens da. Was schneller ist, liest niemand. */
const DWELL_MS = 420;

interface LiveRun extends RunProgress {
  view: RunView | null;
  state: LoadResult['state'] | null;
  /** Das Ende ist erreicht UND die Anzeige ist dort angekommen. */
  settled: boolean;
}

/**
 * Einen Lauf verfolgen und seine Schritte nacheinander zeigen.
 *
 * Gefragt wird, bis er fertig ist. Die Anzeige läuft den echten Schritten nach,
 * jeder steht mindestens `DWELL_MS`: ein Lauf von einer Sekunde spränge sonst vom
 * ersten zum letzten. `onFinished` kommt mit dem echten Ende, nicht mit der
 * Anzeige, damit die Liste dahinter schon stimmt, wenn das Häkchen erscheint,
 * und mit `null`, wenn es den Lauf nicht mehr gibt. Wer es angibt, ist die Karte:
 * was sie liest, geht auch an die Seiten (`subscribeRunUpdates`).
 */
export function useRunProgress(run: RunRef, onFinished?: (view: RunView | null) => void): LiveRun {
  const { apiFetch } = useApp();
  const [view, setView] = useState<RunView | null>(null);
  const [state, setState] = useState<LoadResult['state'] | null>(null);
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const [shown, setShown] = useState(-1);
  const finishedRef = useRef(onFinished);
  useEffect(() => {
    finishedRef.current = onFinished;
  }, [onFinished]);

  useEffect(() => {
    let cancelled = false;
    let sawRunning = false;
    let timer: ReturnType<typeof setTimeout>;

    const poll = async () => {
      const result = await loadRun(apiFetch, run);
      if (cancelled) return;
      setState(result.state);
      if (result.state === 'missing') {
        finishedRef.current?.(null);
        return;
      }
      if (result.state === 'ok') {
        const next = result.view;
        setView(next);
        if (finishedRef.current) emitRunUpdate(run, next);
        if (next.phase) setSeen((prev) => (prev.has(next.phase!) ? prev : new Set(prev).add(next.phase!)));
        if (next.status !== 'running') {
          // Ein Lauf aus der Historie beginnt am Ende: ihn noch einmal vorzuspielen wäre Theater.
          if (!sawRunning && !run.fresh) setShown(Number.MAX_SAFE_INTEGER);
          finishedRef.current?.(next);
          return;
        }
        sawRunning = true;
      }
      timer = setTimeout(() => void poll(), run.kind === 'haproxy' ? FAST_MS : SLOW_MS);
    };

    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [run, apiFetch]);

  const progress = runProgress(view, seen);
  const failed = view?.status === 'error';
  const target = progress.index;

  useEffect(() => {
    if (shown >= target) return;
    // Der erste Schritt sofort, jeder weitere nach seiner Zeit. Ein Fehler wartet nicht.
    const timer = setTimeout(() => setShown((n) => (failed ? target : n + 1)), shown < 0 || failed ? 0 : DWELL_MS);
    return () => clearTimeout(timer);
  }, [shown, target, failed]);

  const index = Math.min(shown, target);
  const ended = view !== null && view.status !== 'running';
  return { ...progress, index, view, state, settled: ended && index >= target };
}
