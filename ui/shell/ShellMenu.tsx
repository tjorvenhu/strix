"use client"

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { usePresence } from "./usePresence"

const GAP = 6
const EDGE = 8
const ROW = ".target-card, .entity-card, tbody > tr"
const NATIVE = "a, input, textarea, select, [contenteditable]"

interface Props {
  /** Inhalt des Auslösers (Icon, Text, Zähler). */
  trigger: ReactNode
  triggerClassName: string
  /** Zugänglicher Name des Auslösers, wenn sein Inhalt allein nicht reicht. */
  ariaLabel?: string
  /** Der Name im Tooltip, für einen Auslöser, der nur ein Symbol ist. */
  tooltip?: string
  /** Die Einträge. `close` schließt das Menü, etwa nach einer Auswahl. */
  children: (close: () => void) => ReactNode
}

/**
 * Menü an seinem Auslöser, darunter und rechtsbündig.
 *
 * Die Fläche steht im Baum hinter ihrem Knopf, damit das Menü in der Tab-Reihenfolge folgt,
 * und liegt als `popover` in der obersten Ebene: eine Tabelle mit eigenem Überlauf schnitte sie
 * sonst ab. Wo unten kein Platz ist, klappt sie nach oben.
 *
 * Steht das Menü an einer Karte oder in einer Zeile (`ROW`), öffnet es auch ein Rechtsklick darauf,
 * dort, wo der Zeiger ist. Auf einem Link, in einem Feld, bei markiertem Text und mit Umschalttaste
 * kommt das Menü des Browsers.
 */
export function ShellMenu({ trigger, triggerClassName, ariaLabel, tooltip, children }: Props) {
  const [open, setOpen] = useState(false)
  const { mounted, closing } = usePresence(open)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  /** Wo der Rechtsklick war. `null`: das Menü hängt an seinem Knopf. */
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null)

  useLayoutEffect(() => {
    const panel = panelRef.current
    const button = triggerRef.current
    if (!mounted || !panel || !button) return
    if (!panel.matches(":popover-open")) panel.showPopover?.()
    const place = () => {
      const { offsetWidth: width, offsetHeight: height } = panel
      if (point) {
        const up = point.y + height > window.innerHeight - EDGE
        const back = point.x + width > window.innerWidth - EDGE
        panel.style.left = `${Math.max(EDGE, back ? point.x - width : point.x)}px`
        panel.style.top = `${Math.max(EDGE, up ? point.y - height : point.y)}px`
        panel.style.transformOrigin = `${up ? "bottom" : "top"} ${back ? "right" : "left"}`
        return
      }
      const at = button.getBoundingClientRect()
      const below = at.bottom + GAP
      const up = below + height > window.innerHeight - EDGE && at.top - GAP - height >= EDGE
      panel.style.left = `${Math.max(EDGE, Math.min(at.right - width, window.innerWidth - EDGE - width))}px`
      panel.style.top = `${up ? at.top - GAP - height : below}px`
      panel.style.transformOrigin = `${up ? "bottom" : "top"} right`
    }
    place()
    window.addEventListener("scroll", place, true)
    window.addEventListener("resize", place)
    return () => {
      window.removeEventListener("scroll", place, true)
      window.removeEventListener("resize", place)
    }
  }, [mounted, point])

  useEffect(() => {
    const row = rootRef.current?.closest(ROW)
    if (!row) return
    const onContextMenu = (event: Event) => {
      const { target, shiftKey, clientX, clientY } = event as MouseEvent
      if (event.defaultPrevented || shiftKey || !(target instanceof Element)) return
      if (target.closest(NATIVE) || rootRef.current?.contains(target) || window.getSelection()?.toString()) return
      event.preventDefault()
      setPoint({ x: clientX, y: clientY })
      setOpen(true)
    }
    row.addEventListener("contextmenu", onContextMenu)
    return () => row.removeEventListener("contextmenu", onContextMenu)
  }, [])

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
    setPoint(null)
    setOpen(true)
    // Die Einträge stehen erst nach dem Rendern im Baum.
    requestAnimationFrame(() => {
      const list = items()
      list[event.key === "ArrowUp" ? list.length - 1 : 0]?.focus()
    })
  }

  return (
    <div
      className="shell-menu"
      ref={rootRef}
      // Mit Tab hinaus: ein Menü, das keinen Fokus mehr hat, liegt sonst über der Seite.
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-label={ariaLabel}
        data-tooltip={open ? undefined : tooltip}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          setPoint(null)
          setOpen((prev) => !prev)
        }}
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
          className={closing ? "shell-menu__panel is-closing" : "shell-menu__panel"}
          inert={closing}
          onKeyDown={onPanelKeyDown}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}
