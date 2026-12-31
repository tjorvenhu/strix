"use client"

import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { BackdropClick, wrapFocus } from "./backdrop"

const FOCUSABLE =
  "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])"
const TITLE = ".modal-title, .confirm-dialog-title, .sheet__title"
/** Liegt über dem Fenster und nimmt Escape selbst: eine offene Auswahl, ein Menü, die Suche. */
const ABOVE =
  ".custom-select-dropdown.is-floating:not(.is-closing), .shell-menu__panel:not(.is-closing), .global-search-overlay:not(.exit-layer)"

/** Die offenen Fenster, das oberste zuletzt. Nur das oberste hört auf die Tastatur. */
const stack: HTMLElement[] = []
/** Wohin der Fokus nach jedem Fenster zurückgeht. */
const origins = new WeakMap<Element, HTMLElement | null>()

/** Das Element, von dem aus das Fenster aufging. Ein Menü ist danach zu, sein Knopf steht noch da. */
function openedFrom(): HTMLElement | null {
  if (typeof document === "undefined") return null
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body) return null
  return active.closest(".shell-menu")?.querySelector<HTMLElement>("button") ?? active
}

function focusable(root: ParentNode | null): HTMLElement[] {
  return [...(root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter(
    (element) => element.getClientRects().length > 0 && !element.closest("[inert]")
  )
}

/** Die Meldungen liegen über dem Fenster und gehören deshalb mit in die Runde. */
const reachable = (box: HTMLElement) => [...focusable(box), ...focusable(document.querySelector(".toast-stack"))]

interface OverlayProps {
  className?: string
  /**
   * Schließt das Fenster, nach einem Klick auf den Hintergrund und nach Escape. Der Aufrufer hält hier
   * auf, was gerade nicht zugehen darf (`!saving && onClose()`). Ohne Angabe schließt nur ein Knopf darin.
   */
  onDismiss?: () => void
  /** Nur Escape, wo ein Klick daneben nichts tun soll. Vorgabe: `onDismiss`. */
  onEscape?: () => void
  /** Der Name für Vorleser. Ohne Angabe der Titel im Fenster (`.modal-title`). */
  label?: string
  children: ReactNode
}

/**
 * Ein Fenster samt der Fläche dahinter. Jedes steht darin und damit am Ende von `body`, egal wo
 * es im Code aufgeht. Im Baum der Seite wäre es an jedes Element gebunden, das sich gerade bewegt
 * (`transform` ist der Bezugsrahmen für `position: fixed`): öffnet sich ein Fenster, während die Seite
 * einblendet, stünde es erst am falschen Ort und spränge dann in die Mitte.
 *
 * Hier steht auch, was jedes Fenster können muss: Rolle und Name für Vorleser, der Fokus bleibt darin
 * und geht danach zurück, Escape und ein Klick daneben schließen das oberste.
 */
export function Overlay({ className, onDismiss, onEscape = onDismiss, label, children }: OverlayProps) {
  const titleId = useId()
  const box = useRef<HTMLDivElement>(null)
  // Beim ersten Rendern gelesen: danach hat ein Feld im Fenster den Fokus schon (`autoFocus`).
  const [from] = useState(openedFrom)
  const [backdrop] = useState(() => new BackdropClick())
  const escape = useRef(onEscape)
  useEffect(() => {
    escape.current = onEscape
  }, [onEscape])

  useEffect(() => {
    const element = box.current
    if (!element) return
    // Ging es aus einem Fenster auf, das dabei zugeht, gilt dessen Herkunft.
    const parent = from?.closest(".modal-overlay")
    const fallback = parent ? (origins.get(parent) ?? null) : null
    origins.set(element, fallback ?? from)
    stack.push(element)
    if (!element.contains(document.activeElement)) element.focus({ preventScroll: true })

    const onKeyDown = (event: KeyboardEvent) => {
      if (stack.at(-1) !== element || event.defaultPrevented || document.querySelector(ABOVE)) return
      if (event.key === "Escape") {
        escape.current?.()
        return
      }
      if (event.key !== "Tab") return
      const stops = reachable(element)
      const next = wrapFocus(stops.length, stops.indexOf(document.activeElement as HTMLElement), event.shiftKey)
      if (next === null) return
      event.preventDefault()
      stops[next].focus()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("keydown", onKeyDown)
      stack.splice(stack.indexOf(element), 1)
      // Hat inzwischen etwas anderes den Fokus (das nächste Fenster, eine neue Seite), bleibt er dort.
      if (document.activeElement && document.activeElement !== document.body) return
      const back = [from, fallback].find((candidate) => candidate?.isConnected)
      back?.focus({ preventScroll: true })
    }
  }, [from])

  // Der Titel gehört dem Inhalt und kann mit ihm wechseln.
  useEffect(() => {
    const element = box.current
    if (!element || label) return
    const title = element.querySelector(TITLE)
    if (!title) return
    title.id ||= titleId
    element.setAttribute("aria-labelledby", title.id)
  })

  return createPortal(
    <div
      ref={box}
      className={className ? `modal-overlay ${className}` : "modal-overlay"}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      onPointerDown={(event) => backdrop.press(event.target === event.currentTarget)}
      onPointerUp={(event) => backdrop.release(event.target === event.currentTarget)}
      onClick={(event) => {
        if (backdrop.take(event.target === event.currentTarget)) onDismiss?.()
      }}
    >
      {children}
    </div>,
    document.body
  )
}
