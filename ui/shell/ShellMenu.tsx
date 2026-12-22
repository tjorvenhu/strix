"use client"

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { usePresence } from "./usePresence"

const GAP = 6
const EDGE = 8

interface Props {
  /** Inhalt des Auslösers (Icon, Text, Zähler). */
  trigger: ReactNode
  triggerClassName: string
  /** Zugänglicher Name des Auslösers, wenn sein Inhalt allein nicht reicht. */
  ariaLabel?: string
  /** Wohin die Fläche aufklappt. Vorgabe: nach unten, rechtsbündig (Kopfzeile). */
  placement?: "below" | "above"
  /** Breite Fläche für Listen mit längeren Texten (Benachrichtigungen). */
  wide?: boolean
  /** Die Einträge. `close` schließt das Menü, etwa nach einer Auswahl. */
  children: (close: () => void) => ReactNode
}

/**
 * Menü an seinem Auslöser: in der Kopfzeile nach unten, am unteren Rand nach oben.
 *
 * Die Fläche steht im Baum hinter ihrem Knopf, damit das Menü in der Tab-Reihenfolge folgt,
 * und liegt als `popover` in der obersten Ebene: eine Tabelle mit eigenem Überlauf schnitte sie
 * sonst ab. Wo unten kein Platz ist, klappt sie nach oben.
 */
export function ShellMenu({ trigger, triggerClassName, ariaLabel, placement = "below", wide = false, children }: Props) {
  const [open, setOpen] = useState(false)
  const { mounted, closing } = usePresence(open)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()

  useLayoutEffect(() => {
    const panel = panelRef.current
    const button = triggerRef.current
    if (!mounted || !panel || !button) return
    panel.showPopover?.()
    const place = () => {
      const at = button.getBoundingClientRect()
      const { offsetWidth: width, offsetHeight: height } = panel
      const below = at.bottom + GAP
      const up = placement === "above" || (below + height > window.innerHeight - EDGE && at.top - GAP - height >= EDGE)
      const left = placement === "above" ? at.left : at.right - width
      panel.style.left = `${Math.max(EDGE, Math.min(left, window.innerWidth - EDGE - width))}px`
      panel.style.top = `${up ? at.top - GAP - height : below}px`
      panel.style.transformOrigin = `${up ? "bottom" : "top"} ${placement === "above" ? "left" : "right"}`
    }
    place()
    window.addEventListener("scroll", place, true)
    window.addEventListener("resize", place)
    return () => {
      window.removeEventListener("scroll", place, true)
      window.removeEventListener("resize", place)
    }
  }, [mounted, placement])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  function items(): HTMLElement[] {
    return Array.from(rootRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']:not([disabled])") ?? [])
  }

  function onPanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const list = items()
    if (list.length === 0) return
    const index = list.indexOf(document.activeElement as HTMLElement)
    let next: number | null = null
    if (event.key === "ArrowDown") next = (index + 1) % list.length
    else if (event.key === "ArrowUp") next = (index - 1 + list.length) % list.length
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = list.length - 1
    if (next === null) return
    event.preventDefault()
    list[next]?.focus()
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
    event.preventDefault()
    setOpen(true)
    // Die Einträge stehen erst nach dem Rendern im Baum.
    requestAnimationFrame(() => {
      const list = items()
      list[event.key === "ArrowUp" ? list.length - 1 : 0]?.focus()
    })
  }

  return (
    <div className="shell-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={onTriggerKeyDown}
      >
        {trigger}
      </button>
      {mounted && (
        <div
          ref={panelRef}
          id={panelId}
          popover="manual"
          role="menu"
          className={[
            "shell-menu__panel",
            wide ? "shell-menu__panel--wide" : "",
            closing ? "is-closing" : "",
          ].join(" ")}
          inert={closing}
          onKeyDown={onPanelKeyDown}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}
