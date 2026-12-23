/**
 * Der Text eines gefangenen Fehlers für eine Meldung.
 *
 * Im `catch` einer Handlung landen zwei Sorten: der eigene Wurf mit der Meldung
 * der Route (`throw new Error(body.error)`), und was der Browser wirft. Den
 * zweiten schreibt der Browser, in seiner Sprache und für Entwickler: „Failed
 * to fetch" bei unterbrochener Verbindung (`TypeError`), „Unexpected token <"
 * bei einer Antwort, die kein JSON ist (`SyntaxError`), dazu `DOMException`
 * (Abbruch, Zwischenablage). Für die gilt `fallback`, der Satz der Seite.
 */
export function errorText(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  if (answerLost(err)) return fallback;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) return fallback;
  return err.message || fallback;
}

/**
 * Ob keine Antwort ankam, oder eine, die nicht von Strix ist. Die Handlung kann trotzdem geschehen
 * sein: Strix steht hinter dem HAProxy, den es neu lädt. Wer das unterscheiden muss, liest den
 * Stand neu, statt einen Fehlschlag zu melden.
 */
export function answerLost(err: unknown): boolean {
  return err instanceof TypeError || err instanceof SyntaxError;
}
