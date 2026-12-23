/**
 * Eine schreibende Anfrage, deren Antwort nicht verloren geht.
 *
 * Die Gegenseite kann die Verbindung abreißen, während sie die Handlung ausführt (sie lädt den Proxy
 * neu, über den die Anfrage läuft). Die Anfrage trägt deshalb eine Kennung, unter der sich die Antwort
 * danach abholen lässt. Gibt es dort keine, gilt der ursprüngliche Fehler. Geschickt wird nie zweimal.
 */

const REQUEST_HEADER = "X-Strix-Request"
const ANSWER_HEADER = "X-Strix-Answer"

/** So lange darf der Proxy weg sein. */
const UNREACHABLE_MS = 12_000
/** So lange darf eine Handlung noch laufen, deren Verbindung weg ist. */
const RUNNING_MS = 4 * 60_000

/** Ohne `randomUUID`: das gibt es nur über HTTPS, und eingerichtet wird Strix über HTTP. */
function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

const isJson = (response: Response) => (response.headers.get("content-type") ?? "").includes("json")

/** Eine Fehlerseite des Proxys statt einer Antwort. */
const fromProxy = (response: Response) => response.status >= 502 && response.status <= 504 && !isJson(response)

export async function fetchOnce(url: string, init: RequestInit): Promise<Response> {
  const id = newId()
  const headers = new Headers(init.headers)
  headers.set(REQUEST_HEADER, id)

  let lost: Response | TypeError
  try {
    const response = await fetch(url, { ...init, headers })
    if (!fromProxy(response)) {
      if (!isJson(response)) return response
      // Ganz lesen: die Verbindung kann auch mitten in der Antwort abreißen.
      const body = await response.arrayBuffer()
      return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
    }
    lost = response
  } catch (err) {
    // Alles andere ist ein Abbruch durch die Seite selbst.
    if (!(err instanceof TypeError)) throw err
    lost = err
  }

  const start = Date.now()
  let lastSeen = start
  while (Date.now() - lastSeen < UNREACHABLE_MS && Date.now() - start < RUNNING_MS) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    try {
      const response = await fetch(`/api/answers/${id}`, { cache: "no-store" })
      if (response.headers.has(ANSWER_HEADER)) return response
      if (fromProxy(response)) continue
      if (response.status !== 202) break
      lastSeen = Date.now()
    } catch {
      // Der Proxy ist noch nicht wieder da.
    }
  }
  if (lost instanceof Response) return lost
  throw lost
}
