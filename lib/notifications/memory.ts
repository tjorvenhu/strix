/**
 * Was der Prozess sich über verschickte Meldungen merkt, für Mail und Kanäle:
 * was gerade läuft, eben gescheitert oder schon verschickt ist. Der dauerhafte
 * Stand liegt in der Datenbank (`state.ts`).
 */

/** Nach einem gescheiterten Versand ruht dieselbe Sache so lange, statt alle zwei Minuten zu scheitern. */
export const RETRY_PAUSE_MS = 15 * 60 * 1000;

interface Memory {
  /** Läuft gerade, ist eben gescheitert oder wurde verschickt: Schlüssel → frühester nächster Versuch. */
  blockedUntil: Map<string, number>;
}

const globalMemory = globalThis as unknown as { __strixNotify?: Memory };

/** Die Sperren, ohne die abgelaufenen. */
export function blockedUntil(now: number): Map<string, number> {
  const blocked = (globalMemory.__strixNotify ??= { blockedUntil: new Map() }).blockedUntil;
  for (const [entry, until] of blocked) if (until <= now) blocked.delete(entry);
  return blocked;
}
