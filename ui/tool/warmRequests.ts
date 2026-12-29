/**
 * Daten holen, bevor jemand klickt.
 *
 * Eine Seite lädt ihre Daten erst, wenn sie dasteht. Zwischen dem Zeigen auf einen Link und
 * dem Klick liegen meist 100 bis 300 ms, genug für die Antwort: `apiFetch` merkt sich je
 * Seite, was sie beim Öffnen liest, und der Rahmen fragt dasselbe vorab, sobald jemand auf
 * ihren Link zeigt. Es gibt deshalb keine Liste, die mit jeder neuen Seite zu pflegen wäre.
 *
 * Eine vorgeholte Antwort gilt einmal, nur kurz und nur beim Öffnen der Seite: was eine offene
 * Seite nachlädt, soll neu sein. Jede Änderung und jeder beendete Vorgang wirft alle weg.
 */

const STORAGE_KEY = "strix-page-requests-v1"
/** Was so kurz nach dem Wechsel gelesen wird, gehört zum Öffnen der Seite. */
const OPENING_MS = 1_000
const FRESH_MS = 8_000
const PER_PAGE = 4

/** Liest der Rahmen auf jeder Seite, oder läuft im Sekundentakt. */
const SHARED = /^\/api\/(auth|activity|nav-counts|account\/security|search|setup|settings\/address|haproxy\/stats\/live)/

let page = ""
let openedAt = 0
let known: Record<string, string[]> | null = null
const warm = new Map<string, { at: number; response: Promise<Response> }>()

function requests(): Record<string, string[]> {
  if (known) return known
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}")
    known = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, string[]>) : {}
  } catch {
    known = {}
  }
  return known
}

/** Eine Seite geht auf: ab jetzt zählt, was sie liest. Beliebig oft mit derselben Seite. */
export function pageOpened(path: string): void {
  if (typeof window === "undefined" || path === page) return
  page = path
  openedAt = Date.now()
}

/** Merkt sich eine lesende Anfrage der Seite. */
export function rememberRequest(url: string): void {
  if (!page || Date.now() - openedAt > OPENING_MS || !url.startsWith("/api/") || SHARED.test(url)) return
  const all = requests()
  const list = Array.isArray(all[page]) ? all[page] : []
  if (list.includes(url)) return
  // Dieselbe Route mit anderen Angaben ersetzt die alte, etwa ein anderer Zeitraum.
  const route = url.split("?")[0]
  all[page] = [...list.filter((entry) => entry.split("?")[0] !== route), url].slice(-PER_PAGE)
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all))
  } catch {
    // Ohne Speicher gilt es bis zum Neuladen.
  }
}

/** Holt vorab, was die Seite unter `path` beim letzten Mal gelesen hat. */
export function warmPage(path: string, load: (url: string) => Promise<Response>): void {
  if (path === page) return
  const list = requests()[path]
  if (!Array.isArray(list)) return
  for (const url of list) {
    const entry = warm.get(url)
    if (entry && Date.now() - entry.at < FRESH_MS) continue
    const response = load(url)
    // Scheitert es hier, meldet das niemand: die Seite fragt dann selbst.
    response.catch(() => warm.delete(url))
    warm.set(url, { at: Date.now(), response })
  }
}

/** Die vorgeholte Antwort, einmal. Eine Absage zählt nicht als Antwort. */
export async function takeWarm(url: string): Promise<Response | null> {
  if (Date.now() - openedAt > OPENING_MS) return null
  const entry = warm.get(url)
  if (!entry) return null
  warm.delete(url)
  if (Date.now() - entry.at > FRESH_MS) return null
  const response = await entry.response.catch(() => null)
  return response?.ok ? response : null
}

/** Nach einer Änderung stimmt nichts Vorgeholtes mehr. */
export function dropWarm(): void {
  warm.clear()
}
