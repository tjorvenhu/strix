import type { BackendTls } from '@/lib/haproxy/config';

/**
 * Wie die Ziele eines neuen Eintrags sprechen, solange es niemand von Hand gewählt hat.
 *
 * Abgeleitet aus den Adressen, die gerade dastehen, und nicht einmal gesetzt: wer eine Adresse
 * berichtigt, nähme das HTTPS der vorigen sonst mit, und ein Ziel mit HTTP wäre dann nicht erreichbar.
 * Eine Antwort des Ziels zählt mehr als ein mitgetipptes Schema.
 */
export function foundTls(targets: readonly string[], answers: Readonly<Record<string, boolean>>, scheme: BackendTls | null): BackendTls {
  const known = targets.map((target) => answers[target.trim()]).filter((https) => https !== undefined);
  if (known.includes(true)) return 'insecure';
  return known.length > 0 ? 'off' : (scheme ?? 'off');
}
