/** Die Wege auf die Seite „Ziele“, an einer Stelle: Suche, Übersicht, Zertifikate und Schutzregeln zeigen alle hierher. */

/** Öffnet das Ziel oder die TCP-Weiterleitung mit dieser Kennung. */
export function targetHref(id: string): string {
  return `/reverse-proxy?dienst=${encodeURIComponent(id)}`;
}

/** Zeigt nur diese Gruppe. */
export function groupHref(slug: string): string {
  return `/reverse-proxy?gruppe=${encodeURIComponent(slug)}`;
}
