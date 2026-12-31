/**
 * Kopfzeilen aus der Anfrage eines Besuchers nehmen, bevor HAProxy sie selbst setzt.
 *
 * Eine Anwendung, die einer Kopfzeile glaubt (`Remote-User`, der Name aus einem Client-Zertifikat),
 * glaubt sie jedem, der sie schickt. Entfernt wird deshalb immer, auch wo HAProxy danach nichts setzt.
 *
 * Verglichen wird nicht der Name, sondern alles, was eine Anwendung für ihn halten könnte:
 *
 * - Groß- und Kleinschreibung. HAProxy führt Namen klein, sobald sie gelesen sind.
 * - Jedes Zeichen an der Stelle des Bindestrichs. CGI, PHP und WSGI machen aus `Remote-User` und
 *   `Remote_User` dieselbe Variable, manche Webserver auch aus `Remote.User`.
 * - Jedes Vorkommen: `del-header` nimmt alle.
 *
 * Rein. Gegen HAProxy prüft `scripts/verify-user-headers.ts`.
 */

/** Was zwei Schreibweisen gemeinsam haben, wenn eine Anwendung sie gleichsetzt. */
export const headerKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '-');

/** Eine Zeile für alle Namen, jeder einmal, in fester Reihenfolge. */
export function stripHeadersRule(names: readonly string[]): string {
  const patterns = [...new Set(names.map(headerKey))].sort().map((key) => key.replace(/-/g, '[^a-z0-9]'));
  return `http-request del-header ^(${patterns.join('|')})$ -m reg`;
}

const START = 'http-request del-header ^(';

/** Ob eine Zeile so beginnt, wie `stripHeadersRule` sie schreibt. */
export const isStripHeadersRule = (line: string): boolean => line.startsWith(START);
