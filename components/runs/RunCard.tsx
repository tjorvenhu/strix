'use client';

import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useT } from '@/lib/i18n/react';
import { doneText, runSubject } from './progress';
import { RunBars, RunRing, SwapText, type VisualTone } from './RunVisual';
import { useRunProgress } from './useRunProgress';
import type { RunRef } from './runs';
import { firstFailedStep, replacesStrix, runTitle, type RunView } from './sources';

/** So lange bleibt ein Erfolg stehen. Ein Fehler bleibt, bis ihn jemand schließt. */
const STAY_MS = 4500;
const LEAVE_MS = 260;

/**
 * Ein laufender Vorgang, unten rechts: Ring, Name, ein Satz. Mehr nicht.
 *
 * Er blockiert nichts, die Seite dahinter bleibt bedienbar. Ein Klick öffnet das
 * Fenster mit den Schritten. Nach dem Häkchen gleitet die Karte von selbst hinaus,
 * außer der Zeiger liegt darauf.
 */
export default function RunCard({
  run,
  hidden,
  onOpen,
  onFinished,
  onLeave,
}: {
  run: RunRef;
  /** Sein Fenster ist offen: die Karte wartet unsichtbar, verfolgt den Lauf aber weiter. */
  hidden: boolean;
  onOpen: () => void;
  /** `null`: den Lauf gibt es nicht mehr. */
  onFinished: (view: RunView | null) => void;
  onLeave: () => void;
}) {
  const { t } = useT();
  const { view, state, stages, index, queued, settled } = useRunProgress(run, onFinished);
  const [held, setHeld] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const leave = useCallback(() => setLeaving(true), []);
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(onLeave, LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leaving, onLeave]);

  const tone: VisualTone = !settled || !view || view.status === 'running' ? 'running' : view.status === 'cancelled' ? 'warning' : view.status;
  useEffect(() => {
    if (tone !== 'success' || held) return;
    // Hinter seinem Fenster hat man das Ende schon gesehen.
    const timer = setTimeout(leave, hidden ? 0 : STAY_MS);
    return () => clearTimeout(timer);
  }, [tone, held, hidden, leave]);
  useEffect(() => {
    if (state !== 'missing') return;
    const timer = setTimeout(leave);
    return () => clearTimeout(timer);
  }, [state, leave]);

  const failed = view ? firstFailedStep(view) : null;
  const stage = stages[Math.min(Math.max(index, 0), stages.length - 1)];
  const offline = state === 'offline' || state === 'signed-out';
  const text =
    tone === 'success' || tone === 'warning'
      ? t(doneText(view!))
      : tone === 'error'
        ? view!.error
          ? t(view!.error)
          : failed
            ? t('Fehlgeschlagen bei: {step}', { step: t(failed.label) })
            : t('Fehlgeschlagen')
        : offline && replacesStrix(run.kind, view?.component)
          ? t('Strix startet gerade neu')
          : queued
            ? t('Wartet auf den vorigen Vorgang')
            : stage
              ? t(stage.doing)
              : t('Wird gestartet');

  if (hidden) return null;
  return (
    <div
      className={['run-card', `run-card--${tone}`, leaving ? 'is-leaving' : ''].join(' ')}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
    >
      <button type="button" className="run-card__open" onClick={onOpen} aria-label={t('Einzelheiten ansehen')}>
        <RunRing index={index} count={stages.length} icon={stage?.icon ?? 'work'} tone={tone} />
        <span className="run-card__text" role="status">
          <span className="run-card__title">{runSubject(view, run) ?? runTitle(view, run, t)}</span>
          <SwapText className="run-card__line" text={text} />
        </span>
      </button>
      {tone !== 'running' && (
        <button type="button" className="run-card__close" onClick={leave} aria-label={t('Schließen')}>
          <X size={15} />
        </button>
      )}
      <RunBars index={tone === 'error' ? index + 1 : tone === 'running' ? index : stages.length} count={stages.length} tone={tone} />
    </div>
  );
}
