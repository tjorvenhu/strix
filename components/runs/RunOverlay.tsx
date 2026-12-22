'use client';

import { useEffect, useRef } from 'react';
import { Check, ChevronRight, X } from 'lucide-react';
import { useNow } from '@/components/useNow';
import { useT } from '@/lib/i18n/react';
import RunStepList from './RunStepList';
import { doneText, runSubject } from './progress';
import { RunRing, SwapText, type VisualTone } from './RunVisual';
import { useRunProgress } from './useRunProgress';
import type { RunRef } from './runs';
import { firstFailedStep, replacesStrix, runContext, runTitle } from './sources';
import { Overlay } from '@/ui/tool/Overlay';

/** Ab hier sagt das Fenster, dass der Tausch von Strix länger dauert als üblich. */
const HANDOVER_SLOW_MS = 3 * 60 * 1000;
/** Bis hier zählt niemand mit. Danach zeigt die Uhr, dass noch etwas geschieht. */
const CLOCK_AFTER_SEC = 5;

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Das Fenster eines Laufs, für alle Arten: groß der Ring, ein Satz, darunter die
 * Reihe der groben Schritte.
 *
 * Es geht nie von selbst auf. Wer etwas auslöst, sieht die Karte unten rechts
 * (`RunCard`) und öffnet das Fenster mit einem Klick. Was die Kommandos ausgaben,
 * steht zugeklappt unter „Technische Details" (`run.details`: aus der Historie
 * gleich offen, dort sucht man genau das).
 *
 * Schließen ist immer sicher: der Lauf gehört dem Server.
 */
export default function RunOverlay({ run, onClose }: { run: RunRef; onClose: () => void }) {
  const { t } = useT();
  const now = useNow();
  const { view, state, stages, index, queued, settled } = useRunProgress(run);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    boxRef.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const tone: VisualTone = !settled || !view || view.status === 'running' ? 'running' : view.status === 'cancelled' ? 'warning' : view.status;
  const running = tone === 'running';
  const elapsedSec = !view ? 0 : ((view.completedAt ? Date.parse(view.completedAt) : now) - Date.parse(view.startedAt)) / 1000;
  const failed = view && !running ? firstFailedStep(view) : null;
  const stage = stages[Math.min(Math.max(index, 0), stages.length - 1)];
  const context = run.context ?? runContext(view);
  const offline = running && (state === 'offline' || state === 'signed-out');
  const steps = view?.steps ?? [];

  const headline = state === 'missing'
    ? t('Diesen Lauf gibt es nicht.')
    : running
      ? queued
        ? t('Wartet auf den vorigen Vorgang')
        : stage
          ? t(stage.doing)
          : t('Wird gestartet')
      : tone === 'error'
        ? t('Das hat nicht geklappt')
        : t(doneText(view!));

  return (
    <Overlay onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal run-window" role="dialog" aria-modal="true" aria-label={runTitle(view, run, t)} tabIndex={-1} ref={boxRef}>
        <button type="button" className="modal-close run-window__close" onClick={onClose} aria-label={t('Dialog schließen')}>
          <X size={18} />
        </button>
        <div className="modal-body run-window__body">
          <RunRing index={index} count={stages.length} icon={stage?.icon ?? 'work'} tone={tone} large />
          <div className="run-window__head" role="status">
            <p className="run-window__subject">
              {runSubject(view, run) ?? runTitle(view, run, t)}
              {context && <span> · {context}</span>}
            </p>
            <SwapText className="run-window__line" text={headline} />
            {running && elapsedSec >= CLOCK_AFTER_SEC && <p className="run-window__clock">{formatDuration(elapsedSec)}</p>}
          </div>

          {stages.length > 1 && (
            <ol className="run-track">
              {stages.map((entry, i) => {
                const broken = tone === 'error' && i === index;
                const done = !broken && (i < index || (!running && tone !== 'error'));
                const active = running && i === index;
                return (
                  <li key={entry.key} className={`run-track__item${done ? ' is-done' : active ? ' is-active' : broken ? ' is-broken' : ''}`}>
                    <span className="run-track__dot">{done ? <Check size={12} strokeWidth={3} /> : broken ? <X size={12} strokeWidth={3} /> : null}</span>
                    <span className="run-track__label">{t(entry.label)}</span>
                  </li>
                );
              })}
            </ol>
          )}

          {tone === 'error' && (view?.error || failed) && (
            <p className="run-window__reason">
              {view?.error ? t(view.error) : t('Fehlgeschlagen bei: {step}', { step: t(failed!.label) })}
            </p>
          )}
          {tone === 'warning' && view?.error && <p className="run-window__reason">{t(view.error)}</p>}
          {offline && <p className="run-window__reason">{offlineText()}</p>}

          {!running && steps.length > 0 && (
            <details className="run-details" open={run.details || undefined}>
              <summary>
                <ChevronRight size={14} />
                {t('Technische Details')}
              </summary>
              <div className="run-details__body">
                <RunStepList steps={steps} />
              </div>
            </details>
          )}
        </div>
      </div>
    </Overlay>
  );

  function offlineText(): string {
    if (run.kind === 'restore') {
      return t(
        'Strix startet mit dem Stand der Sicherung neu. Diese Seite lädt von selbst, sobald es wieder antwortet. Danach melden Sie sich mit einem Konto aus der Sicherung an.'
      );
    }
    if (replacesStrix(run.kind, view?.component)) {
      return view && now - Date.parse(view.startedAt) > HANDOVER_SLOW_MS
        ? t('Das dauert länger als üblich. Die Ausgabe des Containers auf dem Server zeigt, woran es hängt.')
        : t('Strix wird gerade ausgetauscht. Diese Seite lädt von selbst, sobald es wieder antwortet.');
    }
    return t('Strix antwortet gerade nicht. Die Seite versucht es weiter.');
  }
}
