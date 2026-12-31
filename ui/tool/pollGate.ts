/** So lange wartet der Takt auf eine Antwort. Danach gilt sie als verloren, und es geht weiter. */
const HOLD_MS = 20_000

/**
 * Lässt einen Takt aus, solange der vorige noch läuft: hängt die Leitung, stapeln sich sonst die
 * Abfragen, und eine alte Antwort überschreibt eine neue.
 */
export function pollGate(holdMs = HOLD_MS): (load: () => unknown) => void {
  let since: number | null = null
  let latest = 0
  return (load) => {
    const now = Date.now()
    if (since !== null && now - since < holdMs) return
    since = now
    const own = ++latest
    // Meldet sich ein aufgegebener Lauf doch noch, gibt er den Takt seines Nachfolgers nicht frei.
    const free = () => {
      if (own === latest) since = null
    }
    void Promise.resolve(load()).then(free, free)
  }
}
