/**
 * Die Sitzung je Anfrage einmal lesen. `requireCsrf`, `requireSession` und die Sprache der Antwort
 * fragen jede für sich, und jedes Mal wären es dieselben vier Abfragen.
 *
 * Gemerkt wird am Objekt aus `headers()`: Next gibt innerhalb einer Anfrage immer dasselbe zurück
 * (`createRequestStoreImpl` hält es im Speicher der Anfrage), und mit der Anfrage ist es weg.
 *
 * Was an Sitzungen, Passwort, Rolle oder zweitem Faktor etwas ändert, ruft `sessionsChanged`. Danach
 * gilt nichts Gemerktes mehr, in keiner Anfrage. Das ist gröber als nötig und kann deshalb keine
 * Stelle vergessen, die davon betroffen wäre.
 */

const g = globalThis as typeof globalThis & { __strixSessionEpoch?: number };
const remembered = new WeakMap<object, { epoch: number; value: Promise<unknown> }>();

const epoch = () => g.__strixSessionEpoch ?? 0;

export function sessionsChanged(): void {
  g.__strixSessionEpoch = epoch() + 1;
}

export function oncePerRequest<T>(request: object, load: () => Promise<T>): Promise<T> {
  const known = remembered.get(request);
  if (known?.epoch === epoch()) return known.value as Promise<T>;
  const value = load();
  remembered.set(request, { epoch: epoch(), value });
  // Ein Aussetzer der Datenbank gilt nicht für den Rest der Anfrage.
  value.catch(() => remembered.delete(request));
  return value;
}
