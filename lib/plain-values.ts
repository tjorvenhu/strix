/** Kleine Prüfungen für Eingaben, die von außen kommen. Rein, auch für die Oberfläche. */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Ein Text in einer Zeile. Steuerzeichen und Umbrüche werden zu einem
 * Leerzeichen: wo er steht, gibt es keinen Absatz. Maskiert wird beim Schreiben, nicht hier.
 */
export function oneLine(value: string): string {
  return value.replace(/[\p{Cc}\s]+/gu, ' ').trim();
}
