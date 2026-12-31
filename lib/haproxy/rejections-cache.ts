/** Die Auswertung der Abgewiesenen liest bis zu 500.000 Zeilen Log: einmal lesen genügt allen, die im Takt fragen. */

import type { RejectionsView } from './rejections-read';

/** Knapp unter zwei Takten der Oberfläche (30 s): jede zweite Abfrage liest neu, auch wenn sie etwas früher kommt. */
const CACHE_MS = 55_000;

// Am Prozess und nicht im Modul: Next bündelt jede Route für sich, und vergessen wird aus `provision.ts`.
const g = globalThis as typeof globalThis & { __strix_rejections?: { at: number; view: Promise<RejectionsView> } | null };

export function recentRejections(read: () => Promise<RejectionsView>): Promise<RejectionsView> {
  const known = g.__strix_rejections;
  if (known && Date.now() - known.at < CACHE_MS) return known.view;
  const entry = { at: Date.now(), view: read() };
  g.__strix_rejections = entry;
  entry.view.catch(() => {
    if (g.__strix_rejections === entry) g.__strix_rejections = null;
  });
  return entry.view;
}

/** Nach einem Vorgang am Proxy gelten andere Regeln, nach dem Aufheben einer Sperre andere Zahlen. */
export function forgetRejections(): void {
  g.__strix_rejections = null;
}
