import type { LogEntry } from '@/lib/haproxy/log-view';

/**
 * Je Zeile ein Schlüssel, der ihr bleibt, wenn oben neue dazukommen: eine Stelle in der Liste
 * verschöbe sich, und die ganze Tabelle entstünde mit jedem Takt neu, samt Markierung und Fokus.
 * Gleiche Zeilen zählen von der ältesten an, die steht unten.
 */
export function logKeys(entries: readonly Pick<LogEntry, 'time' | 'text'>[]): string[] {
  const seen = new Map<string, number>();
  const keys = new Array<string>(entries.length);
  for (let index = entries.length - 1; index >= 0; index--) {
    const line = `${entries[index].time ?? ''} ${entries[index].text}`;
    const count = seen.get(line) ?? 0;
    seen.set(line, count + 1);
    keys[index] = `${count} ${line}`;
  }
  return keys;
}
