"use client"

import { useEffect } from "react"

const LEAVE_MS = 180

/**
 * Lässt jedes Fenster beim Schließen ausblenden, ohne dass eines davon weiß.
 *
 * Fenster stehen im Baum, solange sie offen sind, und fallen beim Schließen sofort
 * heraus. Diese Schicht sieht das, legt eine tote Kopie an ihre Stelle, die in 180 ms
 * versinkt, und räumt sie weg. Die Kopie nimmt keine Klicks und keinen Fokus an und
 * ist für Vorleser nicht da. Wandert ein Fenster nur im Baum, passiert nichts.
 */
export function ExitLayer() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (!(node instanceof HTMLElement) || node.classList.contains("exit-layer")) continue
          const overlay = node.matches(".modal-overlay") ? node : node.querySelector<HTMLElement>(".modal-overlay")
          // Öffnet im selben Zug das nächste Fenster, soll das alte nicht darüber verblassen.
          if (!overlay || document.contains(overlay) || document.querySelector(".modal-overlay:not(.exit-layer)")) continue
          const ghost = overlay.cloneNode(true) as HTMLElement
          ghost.classList.add("exit-layer")
          ghost.setAttribute("aria-hidden", "true")
          ghost.inert = true
          for (const element of ghost.querySelectorAll("[id]")) element.removeAttribute("id")
          document.body.append(ghost)
          setTimeout(() => ghost.remove(), LEAVE_MS)
        }
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return null
}
