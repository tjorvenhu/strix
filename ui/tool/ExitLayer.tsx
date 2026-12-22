"use client"

import { useEffect } from "react"
import { ghostOf } from "./ghost"

const LEAVE_MS = 180
const WINDOWS = ".modal-overlay, .global-search-overlay"
/** Hinweise und Vorschlagslisten. Die Liste von `Select` und die Menüs blenden selbst aus. */
const LIGHT = ".tooltip-layer, .custom-select-dropdown:not(.is-closing, .is-floating)"

function leave(node: HTMLElement, into: HTMLElement): void {
  const ghost = ghostOf(node, "exit-layer")
  into.append(ghost)
  setTimeout(() => ghost.remove(), LEAVE_MS)
}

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
          // Kleines über der Seite: nur, wenn es selbst wegfällt und nicht, was es trägt.
          if (node.matches(LIGHT)) {
            if (node.style.visibility === "hidden" || !record.target.isConnected) continue
            leave(node, record.target as HTMLElement)
            continue
          }
          const overlay = node.matches(WINDOWS) ? node : node.querySelector<HTMLElement>(WINDOWS)
          // Öffnet im selben Zug das nächste Fenster, soll das alte nicht darüber verblassen.
          if (!overlay || document.contains(overlay) || document.querySelector(":is(.modal-overlay, .global-search-overlay):not(.exit-layer)")) continue
          leave(overlay, document.body)
        }
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])
  return null
}
