/**
 * Welche Fehlerdatei Strix ohne Rückfrage ersetzen darf. Getrennt von `error-pages.ts`: das nimmt auch der
 * Browser, und die Prüfsummen früherer Seiten (`page-history.ts`) braucht nur der Server.
 */

import { writableErrorPages, type ErrorPageEntry } from './error-pages';
import { isFormerStandardPage } from './page-history';

/**
 * Ob Strix eine Datei ohne Rückfrage ersetzen darf: nach einem Update, einer
 * geänderten Darstellung oder beim Start.
 *
 * `digest` ist die Prüfsumme der Datei auf der Platte, `written` die dessen,
 * was Strix zuletzt unter diesem Pfad geschrieben hat (Collection `page_files`).
 * Gibt es diesen Eintrag, entscheidet nur er: jede Abweichung davon hat jemand
 * anderes geschrieben, und eine Seite von Hand wird nicht ohne Rückfrage
 * ersetzt. Ohne Eintrag (geschrieben vor dieser Fassung) gilt nur eine Datei,
 * die Byte für Byte eine Standardseite von Strix ist (`page-history.ts`).
 */
export function isOwnErrorFile(digest: string | undefined, written: string | undefined): boolean {
  if (!digest) return false;
  return written !== undefined ? digest === written : isFormerStandardPage(digest);
}

/**
 * Was das Nachziehen ohne Rückfrage schreibt (`targets`) und was es stehen
 * lässt, weil es eine Seite von Hand ist (`skipped`). Nur unter den Dateien,
 * die ein Schreibvorgang überhaupt anfasst (`writableErrorPages`).
 */
export function followableErrorPages(
  entries: ErrorPageEntry[],
  digests: Map<string, string>,
  written: Map<string, string>
): { targets: ErrorPageEntry[]; skipped: ErrorPageEntry[] } {
  const writable = writableErrorPages(entries);
  const targets = writable.filter((entry) => isOwnErrorFile(digests.get(entry.path), written.get(entry.path)));
  return { targets, skipped: writable.filter((entry) => !targets.includes(entry)) };
}
