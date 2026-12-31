/**
 * Die Läufe im Hintergrund und ihr eines Fenster.
 *
 * Ein Vorgang, der länger dauert als eine Anfrage (Reverse-Proxy, Update,
 * Sicherung, Zurückspielen, Abgleich zwischen Knoten),
 * läuft auf dem Server weiter, egal was der Browser tut. Zu sehen ist er als
 * Karte unten rechts (`RunCard`), die nichts blockiert. Das Fenster
 * (`RunOverlay`) öffnet nur, wer es will: ein Klick auf die Karte oder ein
 * Eintrag der Historie. Beides hängt am Rahmen (`ActivityIndicator`), nicht an
 * der Seite, und übersteht einen Seitenwechsel.
 *
 * Aufgerufen wird von außen über `startRun` und `openRun`, wie die globale Suche
 * (`openGlobalSearch`): ein Context um den ganzen Rahmen wäre für zwei Aufrufe
 * zu viel. Kein React und kein `lib/db` hier, die Seiten importieren es.
 */

import { dropWarm } from '@/ui/tool/warmRequests';
import type { RunStatus } from '@/lib/types';
import type { RunView } from './sources';

export type RunKind = 'haproxy' | 'update' | 'backup' | 'restore' | 'sync';

export interface RunRef {
  kind: RunKind;
  id: string;
  /** Worum es geht, schon übersetzt. Ohne Angabe nennt der Lauf sich selbst (die Domain, der Bestandteil). */
  label?: string;
  /** Ein Wort neben dem Titel des Fensters, schon übersetzt, etwa „Einschalten“. */
  context?: string;
  /** Eben ausgelöst: auch ein Lauf, der schon fertig ist, zeigt seine Schritte noch nacheinander. */
  fresh?: boolean;
  /** „Technische Details" gleich offen. Aus der Historie, dort sucht man sie. */
  details?: boolean;
}

interface RunRequest extends RunRef {
  /** Als Karte zeigen (`startRun`) oder als Fenster (`openRun`). */
  watch: boolean;
}

type Listener = (request: RunRequest) => void;
const openListeners = new Set<Listener>();

/** Das Fenster für einen Lauf öffnen, etwa aus der Historie. */
export function openRun(ref: RunRef): void {
  for (const listener of openListeners) listener({ ...ref, watch: false });
}

/** Ein eben gestarteter Lauf: seine Karte erscheint unten rechts und sagt am Ende, wie es ausging. */
export function startRun(ref: RunRef): void {
  for (const listener of openListeners) listener({ ...ref, fresh: true, watch: true });
}

export function subscribeOpenRun(listener: Listener): () => void {
  openListeners.add(listener);
  return () => {
    openListeners.delete(listener);
  };
}

type UpdateListener = (ref: RunRef, view: RunView) => void;
const updateListeners = new Set<UpdateListener>();

/** Was die Karte eines Laufs gerade gelesen hat. */
export function emitRunUpdate(ref: RunRef, view: RunView): void {
  for (const listener of updateListeners) listener(ref, view);
}

/** Für Seiten, die einen laufenden Vorgang selbst zeigen: die Karte fragt schon, einmal genügt. */
export function subscribeRunUpdates(listener: UpdateListener): () => void {
  updateListeners.add(listener);
  return () => {
    updateListeners.delete(listener);
  };
}

/** `null`: den Lauf gibt es nicht mehr, wie er ausging, weiß niemand. */
type FinishedListener = (ref: RunRef, status: RunStatus | null) => void;
const finishedListeners = new Set<FinishedListener>();

export function emitRunFinished(ref: RunRef, status: RunStatus | null): void {
  // Was vor dem Ende vorgeholt wurde, zeigt den Stand davor.
  dropWarm();
  for (const listener of finishedListeners) listener(ref, status);
}

/** Für Seiten, die nach dem Ende eines Laufs neu laden wollen. Es kommt von der Karte des Laufs. */
export function subscribeRunFinished(listener: FinishedListener): () => void {
  finishedListeners.add(listener);
  return () => {
    finishedListeners.delete(listener);
  };
}

/*
 * Neu laden mitten im Lauf. Beim Tausch von Strix und beim Zurückspielen ist
 * die Seite danach ein anderer Prozess, oft ein anderes Abbild: sie lädt neu,
 * sobald Strix wieder antwortet. Das Fenster soll danach wieder offen sein, aber
 * nur nach diesem Neuladen, nicht nach einem F5 (da zeigt die Karte den Lauf).
 * Nach dem Zurückspielen liegt die Anmeldung dazwischen, deshalb
 * `sessionStorage` und eine Frist.
 */
const REOPEN_KEY = 'strix-reopen-run';
const REOPEN_MAX_AGE_MS = 30 * 60 * 1000;

interface ReopenRun {
  request: RunRequest;
  /** Das Fenster wieder öffnen. Sonst wird der Lauf nur weiter verfolgt, für die Meldung am Ende. */
  open: boolean;
}

export function reloadKeepingRun(reopen: ReopenRun | null): void {
  try {
    if (reopen) sessionStorage.setItem(REOPEN_KEY, JSON.stringify({ ...reopen, at: Date.now() }));
  } catch {
    // Ohne Speicher geht nur das Fenster verloren, nicht der Lauf.
  }
  window.location.reload();
}

/** Liest den Lauf, den das letzte Neuladen offen halten wollte. Gelöscht wird mit `clearReopenRun`. */
export function peekReopenRun(): ReopenRun | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(REOPEN_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as ReopenRun & { at?: number };
    if (!saved.at || Date.now() - saved.at > REOPEN_MAX_AGE_MS || !saved.request) return null;
    return { request: saved.request, open: saved.open === true };
  } catch {
    return null;
  }
}

export function clearReopenRun(): void {
  try {
    sessionStorage.removeItem(REOPEN_KEY);
  } catch {
    // Nichts zu tun.
  }
}

export function runKey(ref: RunRef): string {
  return `${ref.kind}-${ref.id}`;
}
