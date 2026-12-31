'use client';

import { useEffect } from 'react';

/**
 * Eine Seite fängt beim nächsten Öffnen mit dem an, was sie zuletzt zeigte (`lastKept` als Startwert von `useState`,
 * dazu `useKeep`). Sie lädt trotzdem neu, der alte Stand steht nur da, bis die Antwort kommt: sonst blitzt bei jedem Wechsel ein Platzhalter auf.
 *
 * Nur für Gelesenes. Nicht für Einstellungen, aus denen ein Formular seine Felder einmal belegt: die blieben auf
 * dem alten Stand stehen. Wer aus dem alten Stand etwas bearbeiten ließe, wartet auf den neuen.
 *
 * Liegt im Speicher des Fensters und ist mit dem Neuladen weg, also auch nach dem Abmelden. Der Server schreibt
 * nie hinein (Effekte laufen dort nicht), sonst sähe ein Konto den Stand eines anderen.
 */

const MAX_AGE_MS = 15 * 60_000;
const kept = new Map<string, { at: number; value: unknown }>();

export function lastKept<T>(key: string): T | undefined {
  const entry = kept.get(key);
  return entry && Date.now() - entry.at < MAX_AGE_MS ? (entry.value as T) : undefined;
}

/** `null` und eine leere Liste sind kein Stand, sondern das Warten auf einen. */
export function useKeep(key: string, value: unknown): void {
  useEffect(() => {
    if (value === null || (Array.isArray(value) && value.length === 0)) return;
    kept.set(key, { at: Date.now(), value });
  }, [key, value]);
}
