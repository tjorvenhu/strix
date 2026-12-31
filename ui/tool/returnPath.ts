/**
 * Wohin es nach der Anmeldung geht: an die Stelle, an der die Sitzung endete.
 *
 * Der Pfad steht in der Adresse der Anmeldung (`?weiter=`) und kann von jedem stammen, der einen Link
 * verschickt. Er gilt deshalb nur, wenn er auf diese Oberfläche zeigt.
 */

const PARAM = "weiter"
/** Reicht für jede Seite samt Filtern. */
const MAX_LENGTH = 1_000
const HERE = "http://strix.invalid"
/** Dahinter steht keine Seite, auf die jemand zurückwill. */
const NO_PAGE = /^\/(login|setup|forgot-password|reset-password|api)(\/|$)/

/** Der Pfad, wenn man ihm folgen darf, sonst `fallback`. */
export function safeReturnPath(value: string | null | undefined, fallback: string): string {
  if (!value?.startsWith("/") || value.length > MAX_LENGTH || value.includes("\\")) return fallback
  const [path] = value.split(/[?#]/)
  let url: URL
  try {
    url = new URL(value, HERE)
  } catch {
    return fallback
  }
  // `//host` ist eine fremde Seite, und ein Browser streicht Zeilenumbrüche und löst `..` auf, bevor
  // er liest. Ein Pfad, der danach anders aussieht, gilt nicht.
  if (url.origin !== HERE || url.pathname !== path || path.includes("//") || NO_PAGE.test(path)) return fallback
  return url.pathname + url.search + url.hash
}

/** Die Adresse der Anmeldung, die sich merkt, wo jemand gerade ist. */
export function loginUrl(loginPath: string, path: string, home: string): string {
  const back = safeReturnPath(path, home)
  return back === home ? loginPath : `${loginPath}?${PARAM}=${encodeURIComponent(back)}`
}

/** Das Ziel nach der Anmeldung, aus `window.location.search`. */
export function returnPathFrom(search: string, home: string): string {
  return safeReturnPath(new URLSearchParams(search).get(PARAM), home)
}
